# Installed VSIX click-through — Windows, 2026-12-12

## Scope

- **Host:** VS Code **1.150.0** (commit `c1c08d4bc3`), Windows 11 ARM64, Node.js 26.15.0 on `PATH`.
- **Package:** a VSIX built locally from `main` at `2d5781b` with the test publisher `local-clickthrough`, then a VSIX built from this change.
- **Profile:** a separate VS Code window with its own user-data and extensions folders, Workspace Trust off for the trusted runs, and a Code Conductor home pointed at a scratch folder with `CODE_CONDUCTOR_HOME`.
- **Workspaces:** two unrelated scratch Git repositories, `repo-a` and `repo-b`, neither with Code Conductor configuration.
- **Input:** keyboard through the Command Palette and the tree views, plus screenshots of that window only. In the first session, synthetic mouse clicks did not register because the input script was not DPI-aware. The follow-up session below fixed that and used the mouse as well.

| Package | `extension.js` SHA-256 | `ccon.js` SHA-256 |
|---|---|---|
| `main` at `2d5781b` | `45908673dde491e98c3f7b20d4e4766d55d10a77130a7c003e33443fc63d7bca` | `3654cacfc527bd8ba5ff7531efc5e4d0aefef5c0997a5cc052e2ab7986c5c13d` |
| this change | `cd0f60ba68995f86593f1808cfc5c42e36d7eaa8cbdc3fb7053f7b1052f39d67` | unchanged |

## Results against #139

| Check | Result |
|---|---|
| Plan Task updates the Runs view when its task ends, without a manual refresh | Passed. **Plan Task** (objective, then R0) ran `ccon plan` as a VS Code task. Runs then showed "Last task: succeeded" without a refresh. Plan Task prints a plan and records no run, so no run row is expected. |
| Two unrelated repositories cannot show each other's runs | Passed. The run store held one run for `repo-a`, one for `repo-b` and one for a third repository. `repo-a` listed only its own runs, and `repo-b` only its own. Neither showed the third repository's run. |
| A packaged default opens read-only with its origin, and writes nothing | Passed. In `repo-b`, which has no `config/`, Policy › Roles › a role opened `roles.yaml` headed `# packaged: …` and "Effective configuration (read-only)". Afterwards `repo-b` still had no `config/` and `git status` was clean. |
| Rows act from the keyboard | Passed for the rows tried. Enter on a Policy role opened the configuration, and Enter on a run opened its summary (Markdown and preview). The row-contract test covers every row. |
| Activation starts no provider, APM or MCP process | Passed. Two launches compared the processes started under the scratch instance, one with Code Conductor disabled and one with it enabled. Both started the same processes, 15 s after launch: VS Code's own `copilot-runtime.exe`, and the restored terminal's `pwsh`, `OpenConsole` and `conhost`. |
| A run started outside VS Code appears on a clean machine | **Failed on `main`, passed with this change.** See below. |

## Defect found: the first run from a terminal stays hidden on a clean machine

The 2026-12-10 fix arms the run-store watcher once the `runs` folder exists, but only checks during a view refresh. A refresh happens at activation, when a Code Conductor task ends, and on the Refresh buttons. A run started from an ordinary terminal (`ccon run`, with or without `--execute`) ends no VS Code task. So on a home with no `runs` folder yet, the first such run did not appear until the window was reloaded or refreshed by hand. Once the folder existed, the armed watcher picked up later runs within seconds, as before.

**Fix (#139):**
- While the run store does not exist, the extension checks for it every 5 seconds: one `lstat`, and nothing is created.
- When the store appears, the extension arms the watcher, refreshes the views and stops checking.
- The regression test in `tests/vscode/extension-events.test.ts` fails if the check is removed, never stops, or arms without refreshing.

**Re-test on Windows** with the package built from this change:
1. A home folder that did not exist; the window opened on `repo-a`.
2. A dry-run `ccon run --repo . --risk R0 --objective …`, started from a separate PowerShell outside VS Code, exited 0. It created the home and the first run.
3. Seven seconds later, with no refresh, the Overview showed "Latest run: Add a subtract function…" and Runs listed the run.
4. The dry run left `repo-a` unchanged: same branch, no worktree, clean status.

## Follow-up session: task outcomes, multi-root, Refresh buttons and Restricted Mode

This session used the same host and the package built from the change above (`extension.js` `cd0f60ba…`, `ccon.js` `3654cacf…`). It used the fixture run store with runs for `repo-a`, `repo-b` and a third repository, and a third scratch repository, `repo-c`.

| Check | Result |
|---|---|
| A failed task shows as failed | Passed. The window was started with the GitHub CLI's folder removed from its `PATH`, so `ccon doctor` exits 1 (`MISSING required github (gh)`). **Doctor** ran as a task. While it ran, Runs showed "Last task: running". When it ended, Runs showed "Last task: failed" without a refresh, and a warning said "Architect Code Conductor task failed. See its terminal output for diagnostics." The Overview listed GitHub CLI as a missing required tool. |
| A cancelled task shows as cancelled | Passed. **Doctor** was started, then **Tasks: Terminate Task** stopped it while its output was still partial. Runs showed "Last task: cancelled". A notice said the task ended without an exit status, so completion is unverified. In two earlier attempts, the stop arrived after Doctor had already exited 1, and Runs correctly showed "failed". |
| A multi-root workspace asks for a repository first | Passed. With `repo-a` and `repo-b` in one workspace and nothing selected, Overview, Runs and Workstation each showed only **Select a repository**, and no run was listed. Enter on that row opened a picker with both folders. |
| Each selected repository shows only its own state | Passed. After `repo-a` was selected, every view followed it: three runs, its Needs you items, and "Conductor Ready" in the status bar. Enter on the **Repository** row reopened the picker. With `repo-b` selected, the views showed its one run and its own Needs you items. Neither showed the third repository's run. |
| A task's outcome stays with its repository | Passed. **Doctor** run with `repo-b` selected was titled "(repo-b)" by VS Code and set "Last task: succeeded" in `repo-b`'s Runs. After switching back, `repo-a` showed no task row. |
| The view-title Refresh buttons work | Passed with the mouse. Nothing watches `apm.lock.yaml`, so creating or deleting it outside VS Code changes the Workstation **Packs** row only on a refresh. After it was created, the row still said "none" 8 s later. **Refresh** on the Overview title changed it to "APM". After deletion, **Refresh** on the Runs title changed it back to "none". After re-creation, **Refresh Local Discovery** on the Workstation title changed it to "APM". The first click on the Overview button had no effect and the second did. The other two worked on the first click. The likely cause is the synthetic cursor, which jumps without moving. |
| Restricted Mode in a real window | Passed. With Workspace Trust on, **Don't Trust** in Manage Workspace Trust switched the open `repo-a` window to Restricted Mode without a reload. The status bar showed "Conductor: Restricted Mode". The Overview showed "Repository: repo-a · Restricted Mode", "Workstation: not checked" and "Policy: not read". Workstation showed one **Restricted Mode** row. Runs kept listing the three runs, which come from the private run store, not the repository. **Doctor** started no task and said "Trust this workspace through VS Code before running…". Enter on the Workstation **Restricted Mode** row opened Manage Workspace Trust. After **Trust**, every view filled in again without a reload, and the status bar returned to "Conductor Ready". |

**Observed, not fixed here:**
- In a multi-root workspace with no repository selected, the status bar says "Conductor: No Workspace", although a workspace is open. "No repository selected" would match the views. Fixed after this session: the item now says "Conductor: No repository selected" and opens the repository picker. The Doctor session below confirmed it in a window.
- In Restricted Mode, the Workstation title still shows **Doctor** and **Refresh Local Discovery**. Doctor refuses with a clear message. `docs/UI.md` now says so, instead of implying that the buttons are replaced.
- `ccon plan` accepts an objective made only of spaces and exits 0. The VS Code input box passes such an objective on. Fixed after this session: `ccon plan` and `ccon run` refuse an empty or whitespace-only objective with exit 2, trim the rest, and the input box will not accept spaces alone. Unit and CLI tests cover it. On this host, the packaged `ccon.js` exited 2 for `plan --objective '   '` and `run --objective "<tab> "`, and planned `'  Add a test  '` as "Add a test". In a window, **Plan a Task** with four spaces showed "Describe the task in words; spaces alone are not a task.", Enter did not accept it, and no run was created.

## Follow-up session: Doctor and client states

This session used the same host, VS Code 1.150.0, and the package built after the status bar fix (`extension.js` `883103bb…`, `ccon.js` `3654cacf…`). The machine has Claude Code 2.1.341 and Kiro CLI 2.36.0 signed in with subscriptions, Codex installed through npm, the GitHub CLI, APM, and the Claude, Codex and GitHub Pull Requests VS Code extensions. Doctor ran only each client's own status command. No smoke test ran, because that starts a model.

| Check | Result |
|---|---|
| Multi-root status bar | Passed. With `repo-a` and `repo-b` open and nothing selected, the status bar said "Conductor: No repository selected". Clicking it opened the repository picker. After `repo-a` was picked, it said "Conductor Ready". |
| Installed is not reported as signed in | Passed. Workstation **AI clients** said "4 installed" and listed Claude Code, OpenAI Codex, Kiro and Google Antigravity as "installed", and GitHub Copilot as "manual platform". The group tooltip says "Installed means found on this machine. Signed in and trusted are checked by Doctor and by the smoke tests." Each client's tooltip says "Installed. Whether it is signed in and trusted is what Doctor checks." |
| Doctor separates installed, signed in, healthy and trusted | Passed. **Doctor** on the Workstation title ran as a task and ended with "Last task: succeeded". For Claude and Kiro it printed separate lines: `OK harness` (installed, with version), `OK signed-in … (subscription) per \`claude auth status\`` (or `kiro-cli whoami`), `OK healthy`, and `INFO trusted … read/modify: run \`ccon harness-smoke …\``. No client was reported as trusted without a smoke test. Platform clients (GitHub Copilot, Antigravity, Perplexity) printed `INFO … platform/manual` with no sign-in or trust claim. VS Code extensions and tools printed only that they were found. The same lines came from running the packaged `ccon.js doctor` directly. |
| Not signed in | Passed. The window was restarted with `CLAUDE_CONFIG_DIR` pointing to an empty scratch folder. Doctor printed `WARN signed-in claude: not signed in per \`claude auth status\`; assignments will not start until it is.`, still `INFO` for trusted, while Workstation kept showing Claude Code as "installed". |

**Observed, not fixed here:**
- Codex installed with npm on Windows is a `codex.cmd`/`codex.ps1` shim. Code Conductor launches clients only without a shell, so Doctor reports `INFO harness codex … version=unknown/not-applicable` and never checks its sign-in. Workstation, which looks for the command name, shows OpenAI Codex as "installed". The two disagree. Neither claims sign-in or trust. Fixed after this session: discovery now uses the launcher's resolver, and a client found only as a batch wrapper shows "codex.cmd only · cannot start" and is not counted as installed. Unit tests cover it. In a window on this host, without pressing Refresh, the cached discovery from the earlier version was replaced. OpenAI Codex showed a warning icon with "codex.cmd only · cannot start" and a tooltip beginning "Found only as codex.cmd, a script that needs cmd.exe". **AI clients** said "3 installed", and the Overview counted 3 AI clients.
- The tooltips for AI clients, runs, assignments, next actions and roles show Markdown syntax literally, for example `**OpenAI Codex**` and `` `codex` ``. `markdown()` in `apps/vscode/src/extension.ts` adds every tooltip with `appendText`, which escapes it. Fixed after this session: the templates no longer use Markdown syntax, and run data stays escaped. A unit test covers it, and in a window the OpenAI Codex tooltip read "OpenAI Codex · provider openai · preferred surface cli", "Command: codex", and a run's tooltip began "CC-20261212180000-d4 · risk R0", with no `**` or backticks.

## Not covered

- Ending a task with Ctrl+C in its terminal. That reports an exit code, so it shows as failed, not cancelled.
- Doctor's trusted state after a passing smoke test, a client signed in with a separately billed key, and APM counts in a repository with packs.
- Adding or removing a workspace folder while the window is open.
- APM installation, executing runs, providers and pull request actions.
- macOS.
