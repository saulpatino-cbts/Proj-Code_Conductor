# Cockpit edges in an installed VSIX — Linux, 2026-12-15 (#263)

## Scope

The three cockpit edges left untested when #139 was closed
([#263](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/263)):

1. ending a task with Ctrl+C in its terminal;
2. adding or removing a workspace folder while the window is open;
3. APM counts in a repository with a pack installed, in a real window.

Acceptance: each item has a test (or a recorded decision for item 1), and a live check
in an installed VSIX is recorded here.

- **Host:** VS Code **1.150.0**, commit `c1c08d4bc39acf595a956a93846b9cd257d466af`,
  Linux x64 (Ubuntu 24.04 container). This is the official stable archive, run under Xvfb
  and driven by Playwright, with its own user-data and extensions folders.
- **Extension:** a VSIX packaged with `scripts/package-vscode.mjs` from this change, on
  top of `main` at `55e4242`. It used a placeholder publisher ID, so it was never
  published. Installed with `code --install-extension`.

  | File | SHA-256 |
  |---|---|
  | VSIX | `9e766da58e50bb44ca0972609fc598db9115ebe20a8acb7f96eed06079e97275` |
  | extension.js | `8841343f5f33fb4cfceea2a2ac7ab250667b9cb83711ced6f42f8782c8b237c6` |
  | ccon.js | `6dee7c784f2a997d404ec9bde6b33dc2cf04823d29118171abb68c31e705b6fe` |

- **Tools:** APM 0.40.0 and bubblewrap 0.9.0, reached through logging wrappers on `PATH`
  (one log line per start), as in the [#249 smoke](2026-12-15-issue-249-vsix-pack-smoke.md).
  For item 1 the `apm` wrapper slept for 300 seconds instead of auditing, so the audit
  task was still running when Ctrl+C was pressed.
- **Repositories:** `f249`, the #249 fixture with `typescript-distinguished-engineer-pack`
  installed for `claude` and `codex` (one locked dependency), and `f249r`, a copy of it.
  Each had one stored run record (`Live run in f249`, `Live run in f249r`).
- **Workspace:** a `.code-workspace` file. Folders were added and removed by rewriting
  its `folders` list while the window was open, which VS Code applies in place. The first
  folder never changed, so the extension host was not restarted. VS Code's own prompt
  ("Do you trust the authors of the files in this folder?") was answered **Yes** when a
  folder was added.

## Item 1: Ctrl+C in a task terminal

### What happened before the fix

On Linux, with the VSIX from `main` (`55e4242`): **Audit Packs**, then Ctrl+C in its
terminal while the task was running. The terminal printed `^C` and
`Terminal will be reused by tasks` with no exit code. VS Code marked the task tab with a
check mark, and Runs showed **Last task: succeeded**. No notification was shown.

The cause: Node, without a SIGINT handler, dies from the signal, and the terminal
reports a signal death as exit code 0. #263 described Windows, where the task showed as
**failed**; on Linux it was worse, a success.

### Decision and fix

An interrupted task is **cancelled**, never succeeded or failed:

- The task bootstrap (`apps/vscode/src/execution.ts`) exits **130** on SIGINT, the shell
  convention (128 + SIGINT). It applies only to tasks the extension launches; the CLI
  used directly is unchanged. Process groups the CLI started are still reaped by its
  exit handler.
- `TaskLifecycle` reads 130, and Windows' `STATUS_CONTROL_C_EXIT` (`0xC000013A`,
  unsigned or signed), as **cancelled**. Other non-zero codes stay **failed**, and an
  interrupt does not hide a failure among tasks of the same repository.
- The notification for a cancelled task now reads "Architect Code Conductor task was
  interrupted or ended without an exit status; it did not complete."
- Ctrl+C at an approval prompt is a denial, not an interrupt. The CLI records the
  refusal and the task shows the CLI's own result. This is unchanged.

### Live check after the fix

| Step | Observed |
|---|---|
| Audit started | Runs: `Last task: running` |
| Ctrl+C in the task terminal | Terminal: `… terminated with exit code: 130.` |
| | Runs: `Last task: cancelled` (warning icon) |
| | Notification: "Architect Code Conductor task was interrupted or ended without an exit status; it did not complete." |

Not verified live: Windows. The bootstrap handles SIGINT there too (Node emits it for
Ctrl+C in a console), and `0xC000013A` is read as cancelled if a process ends without
the handler, but no Windows window was available to this session.

## Item 2: adding and removing a workspace folder

| Step | Runs | Status bar |
|---|---|---|
| Open with `f249` only | `Live run in f249` | `Conductor Ready` |
| Ctrl+C an audit (item 1) | `Last task: cancelled`, `Live run in f249` | |
| Add `f249r` | `Select a repository` | `Conductor: No repository selected` |
| **Select Repository** lists `f249` and `f249r`; pick `f249r` | `Live run in f249r` only | `Conductor Ready` |
| Remove `f249r` | `Last task: cancelled`, `Live run in f249` | `Conductor Ready` |
| Add `f249r` back | `Select a repository` | `Conductor: No repository selected` |

The removed folder's run disappeared at once, and the remaining folder was used. The
in-memory `Last task: cancelled` survived every change, which shows that the extension
host was not restarted and no reload took place.

**Fix:** before this change, a removed folder stayed recorded as the selected
repository, so adding it back later selected it again without asking. The folder-change
handler now clears a selection that is no longer open.

**Watchers follow added folders.** With `f249r` added while the window was open and
selected, creating `.apm/skills/demo/SKILL.md` in it changed **Own skills** from 0 to 1
within six seconds, with no Refresh. Deleting it changed the count back to 0.

## Item 3: APM counts in a repository with a pack installed

In `f249`, the **Packs** rows read:

| Row | Observed | Matches the repository |
|---|---|---|
| Packs | `APM` | `apm.lock.yaml` present |
| Own skills | `0` | no `.apm/skills` |
| `typescript-distinguished-engineer-pack` | `locked · 97758f943688 · files match the lock` | one locked dependency at that commit |
| Targets | `claude, codex` | `targets` in `apm.yml` |

- After appending a line to one deployed file
  (`.agents/skills/agent-evaluation/SKILL.md`) and running **Refresh**, the pack row read
  `1 file(s) differ from the lock`. After restoring the file (same SHA-256 as before) and
  running **Refresh**, it read `files match the lock` again.
- The counts claim nothing from installation alone: the pack row compares file bytes
  with the hashes the lock records and says so in its tooltip ("A content comparison, not
  an audit."), and the **Audit** row reports audit results separately.
- No APM or bubblewrap process started during activation, while the views were shown
  and refreshed, during the folder changes or during the drift check: the process log
  gained no lines in that session.

## Tests

- `tests/vscode/execution.test.ts`: the real bootstrap, sent SIGINT, exits 130 (POSIX).
- `tests/vscode/task-lifecycle.test.ts`: 130 and both forms of `0xC000013A` are
  cancelled; another non-zero code stays failed, and an interrupt does not hide it.
- `tests/vscode/extension-events.test.ts`:
  - an audit task ending with 130 shows `Last task: cancelled` and the new notification,
    not the failure warning;
  - folders added and removed: the views, the status bar and the APM watchers follow,
    the removed folder's runs and watcher go, a re-added folder is not selected again, and
    removing every folder empties the views.

Each of the four new tests failed with the source changes stashed and passed with them.
Item 3's row logic was already unit tested (#139); this record adds the live check.
