import { chmodSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { conductorHome } from '@code-conductor/core/home';
import { readCheckedFile } from '@code-conductor/context-optimizer/checked-read';
import { INSTALL_ACTIONS, METADATA_FILES, readMetadata, type InstallAction, type InstallPlan, type MetadataFile } from './install-plan.js';
import { LOCAL_SOURCE, planTargets, PREVIEW_PACKS, type PreviewPack } from './projection-preview.js';

/**
 * Owner-private store of computed install plans, so a person can review one in VS Code and apply it
 * by digest. A saved plan is never authority: `--apply` recomputes the plan and requires the same
 * digest plus a fresh terminal approval, so an edited file here can only fail to match.
 */
export const PLAN_STORE_LIMIT = 50;
const PLAN_BYTES = 32 * 1024 * 1024;
const DIGEST = /^[a-f0-9]{64}$/;

export function planStoreDirectory(home = conductorHome()): string { return join(home, 'apm-install', 'plans'); }

export interface SavedPlanSummary {
  digest: string;
  repository: string;
  action: InstallAction;
  /** Catalog name of the pack the plan acts on. */
  name: PreviewPack;
  pack: string;
  savedAt: string;
  counts: { add: number; replace: number; remove: number; unchanged: number };
  blocked: number;
  /**
   * The repository's apm.yml, apm.lock.yaml or .gitignore no longer has the bytes the plan was computed
   * against (for example, because the plan was applied). The digest covers those hashes, so `--apply`
   * would refuse it; plan again. False when the metadata cannot be read: then nothing is claimed.
   */
  outdated: boolean;
  path: string;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** Whether the metadata a plan was computed against differs from `current` (hashes; undefined = absent). */
export function planOutdated(plan: InstallPlan, current: Readonly<Record<MetadataFile, string | undefined>>): boolean {
  return METADATA_FILES.some((path) => {
    const entry = plan.metadata.find((change) => change.path === path);
    // No entry: the file was absent before and after. A blocked plan may omit an entry it could not compute, so it claims nothing.
    if (!entry) return !plan.blocked.length && current[path] !== undefined;
    return entry.beforeSha256 !== current[path];
  });
}

/** Write `<digest>.json` (0600, directory 0700) and keep only the newest `PLAN_STORE_LIMIT` plans. */
export function savePlan(plan: InstallPlan, directory = planStoreDirectory()): string {
  if (!DIGEST.test(plan.digest)) throw new Error('Refusing to save a plan without a valid digest.');
  mkdirSync(directory, { recursive: true, mode: 0o700 }); chmodSync(directory, 0o700);
  const path = join(directory, `${plan.digest}.json`);
  const temporary = join(directory, `.${plan.digest}.${randomUUID()}.tmp`);
  writeFileSync(temporary, `${JSON.stringify({ savedAt: new Date().toISOString(), plan })}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(temporary, path);
  const saved = readdirSync(directory).filter((name) => DIGEST.test(name.replace(/\.json$/, '')) && name.endsWith('.json'))
    .map((name) => ({ name, time: lstatSync(join(directory, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  for (const old of saved.slice(PLAN_STORE_LIMIT)) { try { unlinkSync(join(directory, old.name)); } catch { /* already gone */ } }
  return path;
}

function isPlan(value: unknown): value is InstallPlan {
  if (!value || typeof value !== 'object') return false;
  const plan = value as Partial<InstallPlan>;
  return plan.scope === 'staged-install-plan' && typeof plan.digest === 'string' && DIGEST.test(plan.digest) && typeof plan.repository === 'string'
    && INSTALL_ACTIONS.includes(plan.action as InstallAction) && PREVIEW_PACKS.includes(plan.name as PreviewPack)
    && Array.isArray(plan.targets) && planTargets(plan.targets)
    && typeof plan.pack === 'string' && Array.isArray(plan.metadata) && Array.isArray(plan.projections) && Array.isArray(plan.blocked)
    && (plan.localSource === undefined || (Array.isArray(plan.localSource) && plan.localSource.every((file) => !!file && typeof file === 'object' && typeof file.path === 'string' && LOCAL_SOURCE.test(file.path) && typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256))));
}

/** Read one saved plan by digest; undefined when absent or not a plan this version understands. */
export function readSavedPlan(digest: string, directory = planStoreDirectory()): { plan: InstallPlan; savedAt: string } | undefined {
  if (!DIGEST.test(digest)) return undefined;
  const path = join(directory, `${digest}.json`);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  try {
    const value = JSON.parse(readCheckedFile(path, `${digest}.json`, PLAN_BYTES)) as { savedAt?: unknown; plan?: unknown };
    if (!isPlan(value.plan) || value.plan.digest !== digest || typeof value.savedAt !== 'string') return undefined;
    // The digest covers every other field in the order the planner wrote them, so an edited plan is not shown under its old digest.
    const { digest: _recorded, ...content } = value.plan;
    if (createHash('sha256').update(JSON.stringify(content)).digest('hex') !== digest) return undefined;
    return { plan: value.plan, savedAt: value.savedAt };
  } catch { return undefined; }
}

/** Total bytes one listing reads; the sidebar lists plans on every refresh. */
export const PLAN_LIST_BYTES = 96 * 1024 * 1024;
/** Saved plans for one canonical repository path, newest first. Unreadable entries are skipped, and so are older ones past `PLAN_LIST_BYTES`. */
export function listSavedPlans(repository: string, directory = planStoreDirectory()): SavedPlanSummary[] {
  let names: string[];
  try { names = readdirSync(directory); } catch { return []; }
  const files = names.filter((name) => name.endsWith('.json') && DIGEST.test(name.replace(/\.json$/, '')))
    .map((name) => { try { return { name, stat: lstatSync(join(directory, name), { throwIfNoEntry: false }) }; } catch { return { name, stat: undefined }; } })
    .filter((file) => file.stat?.isFile())
    .sort((a, b) => b.stat!.mtimeMs - a.stat!.mtimeMs)
    .slice(0, PLAN_STORE_LIMIT);
  const summaries: SavedPlanSummary[] = [];
  // Hashes of the repository's metadata now, read once and only when a plan for it is found; null when unreadable.
  let current: Record<MetadataFile, string | undefined> | null | undefined;
  const metadataNow = () => {
    if (current === undefined) {
      try { const text = readMetadata(repository); current = Object.fromEntries(METADATA_FILES.map((path) => [path, text[path] === undefined ? undefined : sha256(text[path]!)])) as Record<MetadataFile, string | undefined>; } catch { current = null; }
    }
    return current;
  };
  let bytes = 0;
  for (const { name, stat } of files) {
    const digest = name.replace(/\.json$/, '');
    // A file too large to be a plan can never be read as one, so it neither counts nor hides older plans.
    if (stat!.size > PLAN_BYTES) continue;
    bytes += stat!.size;
    if (bytes > PLAN_LIST_BYTES) break;
    const saved = readSavedPlan(digest, directory);
    if (!saved || saved.plan.repository !== repository) continue;
    const counts = { add: 0, replace: 0, remove: 0, unchanged: 0 };
    for (const change of [...saved.plan.metadata, ...saved.plan.projections]) if (change.operation in counts) counts[change.operation as keyof typeof counts] += 1;
    summaries.push({ digest, repository, action: saved.plan.action, name: saved.plan.name, pack: saved.plan.pack, savedAt: saved.savedAt, counts, blocked: saved.plan.blocked.length, outdated: ((now) => now ? planOutdated(saved.plan, now) : false)(metadataNow()), path: join(directory, name) });
  }
  return summaries.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
}

/** A fence longer than any backtick run in the text, so file content can never close it. */
function fenced(text: string, language = ''): string {
  // A loop, not a spread: a file with hundreds of thousands of backtick runs must not overflow the call stack.
  let longest = 2;
  for (const match of text.matchAll(/`+/g)) if (match[0].length > longest) longest = match[0].length;
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`;
}
/**
 * Unified-style line diff (`-` removed, `+` added, ` ` kept). Exact for files up to `DIFF_CELLS` line pairs;
 * larger pairs return undefined and the review shows both versions whole instead.
 */
const DIFF_CELLS = 4_000_000;
export function lineDiff(before: string, after: string): string | undefined {
  const a = before.split('\n'); const b = after.split('\n');
  const width = b.length + 1;
  if ((a.length + 1) * width > DIFF_CELLS) return undefined;
  // Longest common subsequence lengths from the end, in one flat buffer: one allocation however lopsided the files are.
  const table = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => table[i * width + j]!;
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) table[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: string[] = []; let i = 0; let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(` ${a[i]}`); i += 1; j += 1; }
    else if (j < b.length && (i === a.length || at(i, j + 1) >= at(i + 1, j))) { out.push(`+${b[j]}`); j += 1; }
    else { out.push(`-${a[i]}`); i += 1; }
  }
  return `${out.join('\n')}\n`;
}
/** One table/list line: newlines flattened, then backslashes and pipes escaped in one pass. */
const cell = (value: string) => value.replace(/[\r\n]+/g, ' ').replace(/[\\|]/g, '\\$&');

/** Plain Markdown source for review. Opened as text, never rendered as HTML by Code Conductor. */
export function planReviewMarkdown(plan: InstallPlan, savedAt?: string): string {
  const action = plan.action === 'remove' ? `Remove ${plan.name} and the files only it deployed` : plan.action === 'update' ? `Update ${plan.name} to its reviewed pin` : `Add ${plan.name}`;
  const lines = [`# APM install plan`, '', `- **Action:** ${cell(action)}`, `- **Pack:** \`${cell(plan.pack)}\``, ...(plan.from ? [`- **Declared before:** \`${cell(plan.from)}\``] : []), `- **Repository:** \`${cell(plan.repository)}\``, `- **Plan digest:** \`${plan.digest}\``, `- **APM:** ${cell(plan.apmVersion)} (staged)`, `- **Targets:** ${plan.targets.map(cell).join(', ')}`];
  if (savedAt) lines.push(`- **Computed:** ${cell(savedAt)}`);
  lines.push('', plan.blocked.length
    ? `> **Blocked.** This plan cannot be applied. Resolve the files below, then plan again.`
    : `> Applying this plan writes exactly the files below. It is not approved yet: **Apply** recomputes the plan, refuses if the digest differs, and asks you in a terminal to type a confirmation code.`);
  if (plan.blocked.length) { lines.push('', '## Blocking conflicts', ''); for (const reason of plan.blocked) lines.push(`- ${cell(reason)}`); }
  lines.push('', '## Files', '', '| Operation | Path | SHA-256 after |', '|---|---|---|');
  for (const change of [...plan.projections, ...plan.metadata]) lines.push(`| ${change.operation} | \`${cell(change.path)}\` | ${change.afterSha256 ? `\`${change.afterSha256.slice(0, 16)}…\`` : '—'} |`);
  if (plan.localSource?.length) {
    lines.push('', '## Local source', '', 'The project\'s own skills under `.apm/skills`, staged with the plan exactly as read. Their projections are listed above; applying refuses if any of these files changes first.', '', '| Path | SHA-256 |', '|---|---|');
    for (const file of plan.localSource) lines.push(`| \`${cell(file.path)}\` | \`${file.sha256.slice(0, 16)}…\` |`);
  }
  const written = plan.projections.filter((change) => (change.operation === 'add' || change.operation === 'replace') && change.after !== undefined);
  if (written.length) {
    lines.push('', '## Projected file contents', '', 'The exact bytes each added file will hold, and for each replaced file a line diff from what the repository holds now (`-` removed, `+` added).', '');
    for (const change of written) {
      const diff = change.operation === 'replace' && change.before !== undefined ? lineDiff(change.before, change.after!) : undefined;
      lines.push(`### \`${cell(change.path)}\` (${change.operation})`, '');
      if (diff !== undefined) lines.push(fenced(diff, 'diff'), '');
      else if (change.operation === 'replace' && change.before !== undefined) lines.push('Before:', '', fenced(change.before), '', 'After:', '', fenced(change.after!), '');
      else lines.push(fenced(change.after!), '');
    }
  }
  lines.push('', '## Metadata after applying', '');
  for (const change of plan.metadata) lines.push(`### \`${cell(change.path)}\` (${change.operation})`, '', change.after === undefined ? 'Removed: no package is declared and `apm_modules/` is present, where native `apm prune` deletes the lock.' : fenced(change.after, change.path.endsWith('.yml') || change.path.endsWith('.yaml') ? 'yaml' : ''), '');
  lines.push('## Audit', '', `The staged native audit passed (output SHA-256 \`${plan.audit.outputSha256}\`). It describes the staging copy; \`--apply\` audits the repository itself after writing.`, '');
  return `${lines.join('\n')}\n`;
}
