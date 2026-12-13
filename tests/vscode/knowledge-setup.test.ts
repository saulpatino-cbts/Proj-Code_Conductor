import { createHash } from 'node:crypto';
import { chmodSync, closeSync, fchmodSync, fstatSync, ftruncateSync, futimesSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowedObsidianArgs, applyKnowledgeLayer, emptyVault, layerPreview, planKnowledgeLayer, type CliOutcome, type ObsidianRunner } from '../../apps/vscode/src/knowledge-setup.js';
import { indexVault } from '../../apps/vscode/src/knowledge.js';
import { createTestSymlink } from '../helpers/symlinks.js';

const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const temporary = (prefix: string) => { const path = realpathSync(mkdtempSync(join(tmpdir(), prefix))); roots.push(path); return path; };
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const ok = (stdout = ''): CliOutcome => ({ status: 0, stdout, stderr: '', timedOut: false, truncated: false });
const linux = process.platform !== 'linux';

function fixture() {
  const repository = temporary('cc-know-repo-');
  writeFileSync(join(repository, 'README.md'), '# Repo\n');
  mkdirSync(join(repository, 'docs')); writeFileSync(join(repository, 'docs/DECISIONS.md'), '# Decisions\n');
  const vault = temporary('cc-know-vault-');
  mkdirSync(join(vault, '.obsidian'));
  // The approved executable: only its path and file identity matter here; the fake runner stands in for it.
  const cli = join(temporary('cc-know-bin-'), 'obsidian');
  writeFileSync(cli, '#!/bin/sh\nexit 0\n'); chmodSync(cli, 0o755);
  return { repository, vault, cli };
}

/**
 * Stands in for the running Obsidian app: answers version and vault info, and creates notes as the CLI documents.
 * `known` gives the vault path Obsidian reports, per info call; `onCreate` runs before a create is carried out.
 */
function fakeObsidian(vault: string, cli: string, options: { version?: string; known?: (call: number) => string; mangle?: boolean; onCreate?: (path: string) => void } = {}) {
  const calls: string[][] = [];
  let infos = 0;
  const run: ObsidianRunner = async (executable, args, cwd) => {
    calls.push([...args]);
    expect(executable).toBe(cli);
    // Never run from the vault: only `vault=<name>` may select it.
    expect(cwd).toBe(dirname(cli));
    if (args[0] === 'version') return ok(`${options.version ?? '1.12.7'}\n`);
    if (args[1] === 'vault') { infos += 1; return ok(`${options.known?.(infos) ?? vault}\n`); }
    if (args[1] === 'create') {
      const path = join(vault, args[2]!.slice('path='.length));
      options.onCreate?.(path);
      mkdirSync(dirname(path), { recursive: true });
      const content = args[3]!.slice('content='.length).replace(/\\n/g, '\n');
      try { writeFileSync(path, options.mangle ? `${content}tampered` : content, { flag: 'wx' }); } catch { return { status: 1, stdout: '', stderr: 'exists', timedOut: false, truncated: false }; }
      return ok(`Created ${path}\n`);
    }
    return { status: 1, stdout: '', stderr: 'unknown command', timedOut: false, truncated: false };
  };
  return { run, calls };
}

describe('optional knowledge layer setup', () => {
  it('accepts only an empty local vault outside the repository and private state', (context) => {
    const { repository, vault } = fixture();
    expect(emptyVault(vault, repository)).toBe(vault);
    writeFileSync(join(vault, 'Existing.md'), 'mine\n');
    expect(() => emptyVault(vault, repository)).toThrow(/not empty/);
    expect(() => emptyVault(join(repository, 'docs'), repository)).toThrow(/outside the repository/);
    expect(() => emptyVault(join(vault, 'missing'), repository)).toThrow(/existing folder/);
    // A folder name the CLI cannot take exactly as `vault=<name>` is refused before any preview.
    const equals = join(temporary('cc-know-eq-'), 'vault=work'); mkdirSync(equals);
    expect(() => emptyVault(equals, repository)).toThrow(/cannot take as a vault name/);
    const link = join(temporary('cc-know-link-'), 'vault');
    if (!createTestSymlink(temporary('cc-know-target-'), link, 'dir')) context.skip('This Windows environment does not permit creating symbolic links.');
    expect(() => emptyVault(link, repository)).toThrow(/not a symlink/);
  });

  it('refuses a vault inside private state reached through a symlinked CODE_CONDUCTOR_HOME', (context) => {
    const { repository } = fixture();
    const state = temporary('cc-know-state-');
    const home = join(temporary('cc-know-homelink-'), 'home');
    if (!createTestSymlink(state, home, 'dir')) context.skip('This Windows environment does not permit creating symbolic links.');
    vi.stubEnv('CODE_CONDUCTOR_HOME', home);
    const inside = join(state, 'notes'); mkdirSync(inside);
    expect(() => emptyVault(inside, repository)).toThrow(/private state/);
    // A home that does not exist yet, below a symlinked ancestor, is compared through that ancestor too.
    vi.stubEnv('CODE_CONDUCTOR_HOME', join(home, 'notes', 'Code Conductor', 'later'));
    expect(() => emptyVault(inside, repository)).toThrow(/private state/);
  });

  it.skipIf(linux)('plans three linked notes with only public repository facts, and previews them in full', () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    const name = plan.folder.split('/')[1]!;
    expect(plan.notes.map((note) => note.path)).toEqual([`Code Conductor/${name}/Project overview.md`, `Code Conductor/${name}/Decisions.md`, `Code Conductor/${name}/Runs and lessons.md`]);
    expect(plan.notes[0]!.content).toContain(sha('# Repo\n'));
    expect(plan.notes[1]!.content).toContain(sha('# Decisions\n'));
    for (const note of plan.notes) { expect(note.sha256).toBe(sha(note.content)); expect(note.content).not.toContain('\\'); }
    const preview = layerPreview(plan);
    for (const note of plan.notes) expect(preview).toContain(note.content.replace(/\n$/, ''));
    expect(preview).toContain(plan.digest);
    expect(preview).toContain(`Obsidian CLI: ${cli}`);
    // The same inputs give the same plan, so the approval binds exact bytes.
    expect(planKnowledgeLayer(vault, repository, cli).digest).toBe(plan.digest);
  });

  it.skipIf(linux)('records only sources the knowledge index will read, and plans nothing the index would refuse to connect', () => {
    const { repository, vault, cli } = fixture();
    writeFileSync(join(repository, 'README.md'), `# Repo\n${'x'.repeat(70 * 1024)}\n`);
    writeFileSync(join(repository, 'docs/DECISIONS.md'), 'api_key: abcdef0123456789abcdef\n');
    const plan = planKnowledgeLayer(vault, repository, cli);
    expect(plan.notes[0]!.content).toContain('sources: []');
    expect(plan.notes[0]!.content).toContain('No README.md source is recorded');
    expect(plan.notes[1]!.content).toContain('sources: []');
    // A repository path the index's metadata rules reject (over 1,000 characters) is refused before anything is written.
    let deep = temporary('cc-know-deep-');
    for (let level = 0; level < 5; level += 1) { deep = join(deep, `${'d'.repeat(200)}${level}`); mkdirSync(deep); }
    expect(() => planKnowledgeLayer(vault, deep, cli)).toThrow(/would not accept/);
    // A repository under a hidden folder is refused before anything is written.
    const hidden = join(temporary('cc-know-hidden-'), '.projects', 'app'); mkdirSync(hidden, { recursive: true });
    expect(() => planKnowledgeLayer(vault, hidden, cli)).toThrow(/hidden or private/);
  });

  it.skipIf(linux)('refuses an Obsidian CLI that a checkout or another user could supply', () => {
    const { repository, vault, cli } = fixture();
    const planted = join(repository, 'obsidian'); writeFileSync(planted, '#!/bin/sh\n'); chmodSync(planted, 0o755);
    expect(() => planKnowledgeLayer(vault, repository, planted)).toThrow(/not trusted/);
    // A folder in the repository whose name starts with two dots is still inside it.
    mkdirSync(join(repository, '..tools'));
    const dotted = join(repository, '..tools', 'obsidian'); writeFileSync(dotted, '#!/bin/sh\n'); chmodSync(dotted, 0o755);
    expect(() => planKnowledgeLayer(vault, repository, dotted)).toThrow(/not trusted/);
    const workspace = temporary('cc-know-workspace-');
    const other = join(workspace, 'obsidian'); writeFileSync(other, '#!/bin/sh\n'); chmodSync(other, 0o755);
    expect(() => planKnowledgeLayer(vault, repository, other, [workspace])).toThrow(/not trusted/);
    // A symlink in the repository is refused by where it is, even when it points at a binary outside.
    const linked = join(temporary('cc-know-linked-'), 'repo'); mkdirSync(linked);
    if (createTestSymlink(cli, join(linked, 'obsidian'), 'file')) expect(() => planKnowledgeLayer(vault, repository, join(linked, 'obsidian'), [linked])).toThrow(/not trusted/);
    // Group-writable is accepted only in the user's own private group (umask 002); world-writable never.
    chmodSync(cli, 0o775);
    if (statSync(cli).gid === process.getgid?.()) expect(planKnowledgeLayer(vault, repository, cli).cli.path).toBe(cli);
    chmodSync(cli, 0o777);
    expect(() => planKnowledgeLayer(vault, repository, cli)).toThrow(/other users/);
    expect(() => planKnowledgeLayer(vault, repository, undefined)).toThrow(/not found/);
  });

  it('allows only the version, vault-identity and create commands for the chosen vault', () => {
    expect(allowedObsidianArgs(['version'], 'Vault')).toBe(true);
    expect(allowedObsidianArgs(['vault=Vault', 'vault', 'info=path'], 'Vault')).toBe(true);
    expect(allowedObsidianArgs(['vault=Vault', 'create', 'path=Code Conductor/repo/a.md', 'content=x'], 'Vault')).toBe(true);
    for (const args of [['vault=Vault', 'eval', 'code=1'], ['vault=Vault', 'create', 'path=Code Conductor/a.md', 'content=x', 'overwrite'], ['vault=Other', 'create', 'path=Code Conductor/a.md', 'content=x'], ['vault=Vault', 'delete', 'path=a.md'], ['vault=Vault', 'plugin:install', 'id=x'], ['dev:cdp'],
      ['vault=Vault', 'create', 'path=../../etc/evil.md', 'content=x'], ['vault=Vault', 'create', 'path=/abs/a.md', 'content=x'], ['vault=Vault', 'create', 'path=Code Conductor/a.txt', 'content=x'], ['vault=Vault', 'create', 'path=Code Conductor/.hidden.md', 'content=x']]) {
      expect(allowedObsidianArgs(args, 'Vault'), args.join(' ')).toBe(false);
    }
    // No empty vault name, and none that could carry another option.
    expect(allowedObsidianArgs(['vault=', 'create', 'path=Code Conductor/a.md', 'content='], '')).toBe(false);
    expect(allowedObsidianArgs(['vault=a=b', 'vault', 'info=path'], 'a=b')).toBe(false);
  });

  it.skipIf(linux)('creates the approved notes, checks the vault before each, reads each back, and leaves a vault the knowledge reader indexes', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    const obsidian = fakeObsidian(vault, cli);
    const result = await applyKnowledgeLayer(plan, obsidian.run);
    expect(result).toEqual({ created: plan.notes.map((note) => note.path) });
    const name = `vault=${plan.vaultName}`;
    expect(obsidian.calls.map((args) => args.slice(0, 2).join(' '))).toEqual(['version', `${name} vault`, `${name} create`, `${name} vault`, `${name} create`, `${name} vault`, `${name} create`]);
    // Every create is exactly vault, create, path and content: never an `overwrite` option.
    expect(obsidian.calls.filter((args) => args[1] === 'create').map((args) => [args.length, args[2]])).toEqual(plan.notes.map((note) => [4, `path=${note.path}`]));
    for (const note of plan.notes) expect(readFileSync(join(vault, note.path), 'utf8')).toBe(note.content);
    const index = indexVault({ vault, folder: plan.folder, repository });
    expect(index.notes.map((note) => note.kind).sort()).toEqual(['decision', 'lesson', 'project']);
    expect(index.notes.flatMap((note) => note.sources.map((source) => source.state))).toEqual(['locally_matched', 'locally_matched']);
    // A second setup refuses: the vault is no longer empty.
    expect(() => planKnowledgeLayer(vault, repository, cli)).toThrow(/not empty/);
  });

  it.skipIf(linux)('writes nothing into a vault Obsidian does not know at this folder, or with an old Obsidian', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    const other = temporary('cc-know-other-');
    const elsewhere = fakeObsidian(vault, cli, { known: () => other });
    expect((await applyKnowledgeLayer(plan, elsewhere.run)).problem).toMatch(/does not know the vault/);
    expect(elsewhere.calls.some((args) => args[1] === 'create')).toBe(false);
    const old = fakeObsidian(vault, cli, { version: '1.11.4' });
    expect((await applyKnowledgeLayer(plan, old.run)).problem).toMatch(/1\.12\.0 or later/);
    expect(old.calls).toHaveLength(1);
    const silent: ObsidianRunner = async () => ({ status: null, stdout: '', stderr: '', timedOut: true, truncated: false });
    expect((await applyKnowledgeLayer(plan, silent)).problem).toMatch(/did not answer in time/);
  });

  it.skipIf(linux)('stops when the vault name starts to mean another folder partway through', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    const other = temporary('cc-know-other-');
    // The first two answers name the chosen folder; from the third, Obsidian resolves the name elsewhere.
    const obsidian = fakeObsidian(vault, cli, { known: (call) => (call <= 2 ? vault : other) });
    const result = await applyKnowledgeLayer(plan, obsidian.run);
    expect(result).toEqual({ created: plan.notes.slice(0, 2).map((note) => note.path), problem: `The vault Obsidian knows as "${plan.vaultName}" is no longer the chosen folder, so setup stopped.` });
    expect(obsidian.calls.filter((args) => args[1] === 'create')).toHaveLength(2);
  });

  it.skipIf(linux)('stops at a note that was not written exactly as previewed, or that appeared as the CLI ran, and names it', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    const mangled = await applyKnowledgeLayer(plan, fakeObsidian(vault, cli, { mangle: true }).run);
    expect(mangled).toEqual({ created: [], unverified: plan.notes[0]!.path, problem: `${plan.notes[0]!.path} was not created exactly as previewed.` });
    // A note the person wrote at the same path just before the create is kept, and reported, never taken as ours.
    const second = fixture();
    const fresh = planKnowledgeLayer(second.vault, second.repository, second.cli);
    const raced = await applyKnowledgeLayer(fresh, fakeObsidian(second.vault, second.cli, { onCreate: (path) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, 'mine\n'); } }).run);
    expect(raced).toMatchObject({ created: [], unverified: fresh.notes[0]!.path });
    expect(readFileSync(join(second.vault, fresh.notes[0]!.path), 'utf8')).toBe('mine\n');
  });

  it.skipIf(linux)('runs nothing when the vault, the folder behind its path or the executable changed after the preview', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    writeFileSync(join(vault, 'Added later.md'), 'mine\n');
    const changed = fakeObsidian(vault, cli);
    expect((await applyKnowledgeLayer(plan, changed.run)).problem).toMatch(/changed since the preview/);
    expect(changed.calls).toEqual([]);
    expect(readFileSync(join(vault, 'Added later.md'), 'utf8')).toBe('mine\n');
    // Another empty folder put at the same path is not the folder that was approved.
    const second = fixture();
    const approved = planKnowledgeLayer(second.vault, second.repository, second.cli);
    renameSync(second.vault, `${second.vault}.old`); roots.push(`${second.vault}.old`);
    mkdirSync(join(second.vault, '.obsidian'), { recursive: true });
    const swapped = fakeObsidian(second.vault, second.cli);
    expect((await applyKnowledgeLayer(approved, swapped.run)).problem).toMatch(/changed since the preview/);
    expect(swapped.calls).toEqual([]);
    // Nor is a replaced executable.
    const third = fixture();
    const before = planKnowledgeLayer(third.vault, third.repository, third.cli);
    writeFileSync(third.cli, '#!/bin/sh\necho replaced\nexit 0\n');
    const replaced = fakeObsidian(third.vault, third.cli);
    expect((await applyKnowledgeLayer(before, replaced.run)).problem).toMatch(/changed since the preview/);
    expect(replaced.calls).toEqual([]);
  });

  it.skipIf(linux)('stops when the executable changes during setup, even keeping its size and time, or only its mode', async () => {
    for (const change of ['content', 'mode'] as const) {
      const { repository, vault, cli } = fixture();
      const plan = planKnowledgeLayer(vault, repository, cli);
      const obsidian = fakeObsidian(vault, cli);
      const result = await applyKnowledgeLayer(plan, async (executable, args, cwd) => {
        const outcome = await obsidian.run(executable, args, cwd);
        if (args[0] === 'version') {
          const descriptor = openSync(cli, 'r+');
          try {
            const before = fstatSync(descriptor);
            if (change === 'content') {
              const text = '#!/bin/sh\nexit 9\n';
              writeSync(descriptor, text, 0);
              ftruncateSync(descriptor, Buffer.byteLength(text));
              futimesSync(descriptor, before.atime, before.mtime);
            } else fchmodSync(descriptor, 0o700);
            expect(fstatSync(descriptor).size).toBe(before.size);
          } finally { closeSync(descriptor); }
        }
        return outcome;
      });
      expect(result, change).toEqual({ created: [], problem: 'The Obsidian CLI executable changed after the preview, so setup stopped.' });
      expect(obsidian.calls, change).toEqual([['version']]);
    }
  });

  it.skipIf(linux)('stops when the vault folder is replaced while Obsidian answers, or during the last create', async () => {
    const swap = (vault: string) => { renameSync(vault, `${vault}.old`); roots.push(`${vault}.old`); mkdirSync(join(vault, '.obsidian'), { recursive: true }); };
    const first = fixture();
    const plan = planKnowledgeLayer(first.vault, first.repository, first.cli);
    const during = fakeObsidian(first.vault, first.cli, { known: (call) => { if (call === 1) swap(first.vault); return first.vault; } });
    expect((await applyKnowledgeLayer(plan, during.run)).problem).toMatch(/does not know the vault|no longer the one that was approved/);
    expect(during.calls.some((args) => args[1] === 'create')).toBe(false);
    const second = fixture();
    const last = planKnowledgeLayer(second.vault, second.repository, second.cli);
    let creates = 0;
    // The third create lands in a replacement folder at the same path: a valid note, but not in the approved vault.
    const replaced = fakeObsidian(second.vault, second.cli, { onCreate: () => { creates += 1; if (creates === 3) swap(second.vault); } });
    const result = await applyKnowledgeLayer(last, replaced.run);
    expect(result).toEqual({ created: last.notes.slice(0, 2).map((note) => note.path), unverified: last.notes[2]!.path, problem: `The folder at ${last.vault} is no longer the one that was approved, so setup stopped.` });
  });

  it.skipIf(linux)('stops when something else writes to the vault during setup, such as another window\'s setup', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    let creates = 0;
    const obsidian = fakeObsidian(vault, cli, { onCreate: () => { creates += 1; if (creates === 1) { mkdirSync(join(vault, 'Code Conductor', 'Other'), { recursive: true }); writeFileSync(join(vault, 'Code Conductor', 'Other', 'Project overview.md'), 'other\n'); } } });
    const result = await applyKnowledgeLayer(plan, obsidian.run);
    expect(result).toEqual({ created: [plan.notes[0]!.path], problem: 'The vault now holds something this setup did not create, perhaps another window\'s setup, so setup stopped.' });
    expect(obsidian.calls.filter((args) => args[1] === 'create')).toHaveLength(1);
  });

  it.skipIf(linux)('stops before the next command when knowledge is turned off during setup', async () => {
    const { repository, vault, cli } = fixture();
    const plan = planKnowledgeLayer(vault, repository, cli);
    let enabled = true;
    const obsidian = fakeObsidian(vault, cli);
    const result = await applyKnowledgeLayer(plan, async (executable, args, cwd) => { const outcome = await obsidian.run(executable, args, cwd); if (args[1] === 'create') enabled = false; return outcome; }, () => enabled);
    expect(result).toEqual({ created: [plan.notes[0]!.path], problem: 'Knowledge was turned off, or the workspace changed, so setup stopped.' });
    expect(obsidian.calls.filter((args) => args[1] === 'create')).toHaveLength(1);
  });
});
