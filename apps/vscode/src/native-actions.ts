import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { formatCommand, printable, type NextAction } from '@code-conductor/runtime/next-actions';

/**
 * What the extension may do for a next action. Every operation either hands
 * the person to a native surface or copies a command for them to run; none
 * pushes, opens pull requests, signs in or executes a provider.
 */
export type NativeOperation =
  | { type: 'open_source_control'; path: string }
  | { type: 'copy_command'; text: string }
  | { type: 'run_cli'; args: string[] }
  | { type: 'show'; text: string };

/** Read-only `ccon` commands the extension may start in a task terminal on the person's click. */
const READ_ONLY_CLI = new Set(['handoff', 'next']);
const PLAIN_ARGUMENT = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
/** A plain value or flag such as `--run`; never shell syntax, spaces or substitutions. */
const PLAIN_CLI_ARGUMENT = /^(--?)?[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

/** True when `path` is an existing directory strictly inside `root` after resolving symlinks. */
function within(root: string, path: string): boolean {
  if (!isAbsolute(path)) return false;
  try {
    const offset = relative(realpathSync.native(root), realpathSync.native(path));
    return offset !== '' && !offset.startsWith('..') && !isAbsolute(offset);
  } catch { return false; }
}

/** The trimmed first line of a small regular file that is not a symlink. */
function smallFileLine(path: string): string | undefined {
  let descriptor: number;
  try { descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); } catch { return undefined; }
  try {
    // Read through the descriptor that was checked, so the file cannot be swapped between the check and the read.
    const stat = fstatSync(descriptor);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!stat.isFile() || stat.size > 4096 || !entry || entry.isSymbolicLink() || entry.ino !== stat.ino || entry.dev !== stat.dev) return undefined;
    const buffer = Buffer.alloc(stat.size);
    const length = readSync(descriptor, buffer, 0, stat.size, 0);
    return buffer.subarray(0, length).toString('utf8').split('\n')[0]!.trim() || undefined;
  } finally { closeSync(descriptor); }
}

/** A linked worktree's administrative folder, from the `gitdir:` line of its `.git` file. */
function adminFolder(worktree: string): string | undefined {
  const match = /^gitdir: (.+)$/.exec(smallFileLine(join(worktree, '.git')) ?? '');
  return match ? realpathSync.native(resolve(worktree, match[1]!)) : undefined;
}

/** The common Git folder an administrative folder belongs to: the one its `commondir` names, or itself when it has none. */
function commonOf(admin: string): string {
  const common = smallFileLine(join(admin, 'commondir'));
  return common ? realpathSync.native(resolve(admin, common)) : admin;
}

/**
 * The repository's common Git folder: its real `.git` folder; or, when `.git` is a file, the folder it points
 * to, which is a linked worktree's administrative folder (with `commondir`) or a `--separate-git-dir` folder.
 */
function commonGitFolder(repository: string): string | undefined {
  const dotGit = join(repository, '.git');
  const stat = lstatSync(dotGit, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return realpathSync.native(dotGit);
  if (!stat?.isFile()) return undefined;
  const admin = adminFolder(repository);
  return admin ? commonOf(admin) : undefined;
}

/**
 * True when `path` is a linked worktree registered to `repository`: its `.git` file names a folder directly
 * under the repository's common `.git/worktrees` (a real folder, not a symlink), and that folder's own
 * `gitdir` file points back to this worktree. A forged pointer from another folder fails the second check.
 * The shared worktree root holds worktrees of every repository.
 */
export function worktreeOf(repository: string, path: string): boolean {
  if (!isAbsolute(repository) || !isAbsolute(path)) return false;
  try {
    const common = commonGitFolder(repository);
    if (!common) return false;
    const worktrees = join(common, 'worktrees');
    const listing = lstatSync(worktrees, { throwIfNoEntry: false });
    if (!listing || listing.isSymbolicLink() || !listing.isDirectory()) return false;
    const admin = adminFolder(path);
    const offset = admin ? relative(worktrees, admin) : '';
    if (!admin || !offset || offset.startsWith('..') || isAbsolute(offset) || /[\\/]/.test(offset)) return false;
    const back = smallFileLine(join(admin, 'gitdir'));
    if (!back || realpathSync.native(resolve(admin, back)) !== realpathSync.native(join(path, '.git'))) return false;
    // Git takes shared refs and configuration from the admin folder's own `commondir`: it must be this repository's.
    return commonOf(admin) === common;
  } catch { return false; }
}

/**
 * With `runtime` (the bundled ccon.js of the installed extension), copied `ccon` commands
 * name it explicitly: an extension install puts nothing on PATH. With `repository`, Source
 * Control opens only a worktree of that repository.
 */
export function nativeOperation(action: NextAction, worktreeRoot: string, runtime?: string, repository?: string): NativeOperation {
  if (action.kind === 'review_changes' && action.path && isAbsolute(action.path) && within(worktreeRoot, action.path) && (repository === undefined || worktreeOf(repository, action.path))) {
    return { type: 'open_source_control', path: action.path };
  }
  const [first] = action.commands ?? [];
  if (action.commands?.length === 1 && first?.[0] === 'ccon' && READ_ONLY_CLI.has(first[1] ?? '') && first.slice(1).every((arg) => PLAIN_CLI_ARGUMENT.test(arg))) {
    return { type: 'run_cli', args: first.slice(1) };
  }
  if (action.commands?.length) return { type: 'copy_command', text: action.commands.map((argv) => formatCommand(runtime && argv[0] === 'ccon' ? ['node', runtime, ...argv.slice(1)] : argv)).join('\n') };
  // Run-record text is untrusted: one line each, with control and format characters replaced.
  return { type: 'show', text: `${printable(action.title, 600, false)}\n${printable(action.detail, 2000, false)}` };
}

export interface SignInHint { instructions: string; command?: string; docs?: string }

/** Official sign-in guidance from packaged capabilities; anything malformed is dropped, never executed. */
export function signInHint(value: unknown): SignInHint | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { instructions, command, docs } = value as Record<string, unknown>;
  if (typeof instructions !== 'string' || !instructions) return undefined;
  const hint: SignInHint = { instructions };
  if (Array.isArray(command) && command.length && command.every((part) => typeof part === 'string' && PLAIN_ARGUMENT.test(part))) hint.command = formatCommand(command as string[]);
  if (typeof docs === 'string' && /^https:\/\/[^\s]+$/.test(docs)) hint.docs = docs;
  return hint;
}
