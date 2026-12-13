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

## Audit against the acceptance criteria, 2026-12-13

Each acceptance criterion of #139 was checked against the evidence above, the code and the tests. Two outside reviewers then looked for gaps: Codex CLI (`codex exec -s read-only`, two rounds) and Google Antigravity (`agy --mode plan --sandbox`, one usable round; its first round was refused permission to run commands and produced nothing). They read the code but changed nothing; every claim they made was checked here before acting on it. Every fix has a test that fails without it.

| Criterion | Before this audit | Now |
|---|---|---|
| 1. A new plan appears with its task state, without a manual refresh; failed or cancelled is never shown as succeeded | Partly met. **Plan a Task** ran `ccon plan`, which records nothing, so no run appeared. With two tasks in one repository, a success ending last replaced an earlier failure. | Met. **Plan a Task** now runs a dry `ccon run` (no `--execute`): it saves the plan and a `run.planned` event, and starts no gates, worktree or model. The run appears when the task ends. With several tasks, the worst outcome (failed, then cancelled, then succeeded) is shown once the last one ends. |
| 2. Unrelated repositories and a multi-root workspace cannot show or act on each other's runs | Mostly met. A run action row passed only an index, so a list that changed under it could act on a different action. A relative `CODE_CONDUCTOR_HOME` made the extension and its tasks read different run stores. | Met, except a cloned repository at a path an earlier repository used (below). Rows pass the action's identity; a changed list says "Refresh Runs and choose again" instead of acting, and so does the picker when the run changes while it is open. `CODE_CONDUCTOR_HOME` is resolved to an absolute path and passed to tasks. |
| 3. Every row and command produces a result; a missing prerequisite says so | Partly met. Toolbar commands with no repository selected returned without a word. | Met. They now say "Open a repository folder…" or offer **Select Repository**, and continue once one is picked. The row-contract test now also clicks every view-title button, in Restricted Mode, with APM packs, in a multi-root workspace and with no folder. |
| 4. A packaged default opens read-only with its origin and writes nothing | Met (above). | Met. |
| 5. Doctor, client state and APM counts claim nothing from installation alone | Partly met. Doctor printed `OK apm-lock` for any file named `apm.lock.yaml`, even malformed or a folder. | Met. Doctor says the lock "is present; its integrity is not checked here (run `ccon apm-audit .`)", and a folder with that name is not a lock. |
| 6. Activation starts no provider, APM or MCP process | Met (above). A malformed `.code-conductor/config.json` stopped activation. | Met. Activation continues; the status bar says "Conductor: Configuration error", and views that read configuration show one row naming the file. Watching APM files adds file watchers only, no process. |
| 7. Packaged VSIX tested on Windows and another host, or host validation marked outstanding; tested in an unrelated empty repository | Windows met, empty repository met. The other host was the Marketplace 0.2.0 package on Linux (2026-12-10), not this build. | Met. The same build passed on Linux arm64 (Ubuntu 26.04 under WSL, VS Code 1.150.0); see "Second host" below. |

**Window checks of this build** (VS Code 1.150.0, Windows 11 ARM64; `extension.js` `d3b88941…`, `ccon.js` `d0284f8f…`):
- **Plan a Task** with R0 in `repo-a`: the task showed `"execute": false` and `"worktrees": []`. Without a refresh, Runs showed "Last task: succeeded" and the run, and the Overview showed it as the latest run. Expanding it showed "Planned only · nothing was executed". `repo-a` stayed clean with no extra worktree; the home held only that run, with the single event `run.planned`, and no `worktrees` folder.
- Multi-root workspace, nothing selected: the Runs **+** button showed "Select which repository Architect Code Conductor should use." with **Select Repository**. Choosing it opened the picker; after `repo-a` was picked, **Plan a Task** continued to its objective box and every view followed `repo-a`. (The synthetic click registered on the notification button only after the pointer moved onto it first, like the Overview button in the earlier session.)
- `repo-d` with `{ not json` in `.code-conductor/config.json`: the window loaded, the status bar said "Conductor: Configuration error", and Overview and Workstation showed "This view could not be loaded" with a tooltip naming the file. After the file was fixed, the row and the status item each refreshed everything.
- **Defect found and fixed in this session:** the Overview title's **Refresh** redrew the rows but left "Conductor: Configuration error" in the status bar. While a configuration error is recorded, that button now does the full refresh. A test covers it, and in the window one click turned the status bar to "Conductor Ready".

**Reviewer findings and what happened to each:**
- Fixed (Codex, round 1): plan never appeared in Runs; stale action index; silent toolbar commands; a later success hiding a failure; malformed preferences breaking activation; Packs rows stale until a refresh (APM files are now watched per folder); Doctor's `apm-lock` overclaim.
- Fixed (Codex, round 2): an objective of `--execute` was read as the flag; the dry run created the worktree folder; relative `CODE_CONDUCTOR_HOME`; action identity collisions; the picker acting on a changed run; watcher patterns that missed a new `.apm` folder; a test that checked only arguments; a folder named `apm.lock.yaml` counted as a lock.
- Fixed (Antigravity): **Select Repository** now continues the command; the row-contract test checks results, not only registration; the configuration-error status runs Refresh; the error row's label no longer assumes the cause; watchers are rooted in each workspace folder.
- Not fixed, recorded as a risk: runs are matched to a repository by its canonical path. A different repository cloned later into a path an earlier repository used would show that earlier repository's runs. Telling them apart needs a durable repository identity, which is a design decision for the owner.

## Second host: Linux arm64, 2026-12-13

The same build (`extension.js` `d3b88941…`, `ccon.js` `d0284f8f…`, built from `8fc4b1e`) was installed in VS Code 1.150.0 for Linux arm64 on Ubuntu 26.04 under WSL, shown on the desktop through WSLg. VS Code came from Microsoft's arm64 tarball and ran with `--disable-gpu`; the shared libraries it lacked (`libnspr4`, `libnss3`, `libasound2t64`) were unpacked into the user's home folder, without root. The window used an isolated profile, workspace trust disabled, and an unrelated scratch repository with one commit. Input was sent with `xdotool` to that window only.

- Activation: the Conductor views loaded and the status bar said "Conductor: Setup". Workstation reported this host as it is: GitHub CLI missing (required), Codex installed.
- **Plan a Task** with R1: without a refresh, Runs showed "Last task: succeeded" and the run, and the Overview showed it as the latest run. `git status --porcelain` in the repository stayed empty and `git worktree list` showed only the main checkout.
- `{ broken` in `.code-conductor/config.json` and **Refresh Local Discovery**: the window stayed loaded, the status bar said "Conductor: Configuration error", and Overview and Workstation showed "This view could not be loaded". After the file was changed to `{"version":1}`, the Runs title's **Refresh** (`codeConductor.refreshRuns`) restored both views and the status bar went to "Conductor: Setup" (Setup, not Ready, because the GitHub CLI is missing on this host).
- A first attempt appeared to fail: "Refresh Runs" is not in the Command Palette, so typing it there ran the top match, **Focus on Runs View**. Clicking the title button worked. This was a harness error, not a defect.
- Not repeated on this host: the multi-root **Select Repository** check (passed on Windows above).

## Re-audit after #140, #141 and #142, 2026-12-13

Between the first audit (merge `8fc4b1e`) and `0137aa0`, #140, #141 and #142 added about 1,950 lines to `apps/vscode` and `tests/vscode`: pull request and checks rows, connected knowledge rows and commands, the Packs **Related knowledge** row and new Command Palette commands. Each criterion was checked again on `0137aa0`. No product defect was found, so only tests changed. Every new test was checked with a red check: the source was mutated, the test failed, and the source was restored.

| Criterion | Evidence on `0137aa0` | Red checks |
|---|---|---|
| 1. A plan appears without a refresh; failed or cancelled is never shown as succeeded | The existing tests still pass. | A later success hiding an earlier failure, and a cancelled task shown as succeeded, each fail the suite. |
| 2. Runs are scoped to the selected repository | The existing tests still pass. The path-reuse risk is unchanged and moved to [#260](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/260). | Matching every run to every repository fails the suite. |
| 3. Every row and command gives a result | New test: with knowledge connected, a pull request link and packs, every row of the four views gives a visible result, including **Pull request #7**, **Checks**, **Find knowledge by source**, **Search note text**, **Disconnect knowledge vault** and both **Related knowledge** rows. Every contributed command not hidden from the Command Palette, run with no arguments, also gives one. Knowledge and APM state are reset before each command, and no message shown may contain crash text. | Silencing the pull request row, **Search Knowledge** or **Inspect Orchestrator** each fails with "no visible result". |
| 4. A packaged default opens read-only | Unchanged; the existing tests still pass. | Not repeated. |
| 5. No overclaim | Unchanged; the existing tests still pass. The live trusted and billed-key states moved to [#261](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/261). | Not repeated. |
| 6. Activation starts no provider, APM or MCP process | New test, warm start (the cached discovery and the workspace fingerprint match the last launch): with knowledge connected, packs and a pull request link, activation, rendering all four views and 6 seconds of timers (the refresh debounce and one run-store poll) start no process through any `child_process` launcher, no task and no vault scan, and the start is recorded as `warm`. New test, first run, on every platform: the only processes are `which` (`where` on Windows) PATH probes, one per command name, with no shell and a 2-second limit, even when every probe finds its command and the views are rendered. | Rediscovering on a warm start, or probing through a shell, each fails a test. |
| 7. VSIX on Windows and another host | Unchanged from the first audit. The macOS host and the screenshots or recording that #139 asked for moved to [#262](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/262). | Not applicable. |

**What the first audit said, corrected:** "Activation starts no provider, APM or MCP process" holds. "Starts no process" does not hold on a first run or after a configuration change: discovery then runs the PATH probes above. A warm start runs none (ADR 0008, items 5 and 6).

**Reviewers.** Codex CLI (`codex exec -s read-only`) and Google Antigravity (`agy --mode plan --sandbox`, asked to answer from the patch without calling tools; earlier headless rounds were refused permission to read files) reviewed the patch read-only. Every claim was checked before acting on it.
- Fixed: every `child_process` launcher (`spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync`, `fork`) is now recorded, not only three; timers are advanced past the 5-second run-store poll; APM discovery is restored after Refresh so APM rows are swept; state is reset before each Command Palette command; the first-run probes are checked for one plain command name each, no duplicates, no shell and a time limit, on every platform and with every probe found; the warm test asserts that the start was recorded as warm; crash text in a shown message fails the test.
- Checked and not changed: the extension and the packages it loads import only `spawn` and `spawnSync`, by name, from `node:child_process`; no default import or bare `child_process` specifier exists. A pull request row that passes on the origin warning in this sweep is acceptable here, because the exact GitHub URLs are asserted by the #140 tests. `resolveExecutable` only reads the file system.
- Not changed, recorded: the warm fixture computes its fingerprint with the production function, so a fingerprint that stopped changing would not fail this test (`tests/vscode/startup.test.ts` covers fingerprint changes). The tree walk follows each node's `children` rather than calling `getChildren(item)`; the views build their children eagerly today. The vault check spies on `indexVault` and does not watch the file system.

## Not covered

Follow-ups opened when #139 was closed: [#260](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/260) (path reuse), [#261](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/261) (Doctor trusted and billed-key states), [#262](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/262) (macOS and screenshots) and [#263](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/263) (Ctrl+C, workspace folder changes, APM counts).


- The multi-root check on the second host; it passed on Windows.
- A different repository later cloned at a path an earlier repository used, above.
- Ending a task with Ctrl+C in its terminal. That reports an exit code, so it shows as failed, not cancelled.
- Doctor's trusted state after a passing smoke test, a client signed in with a separately billed key, and APM counts in a repository with packs.
- Adding or removing a workspace folder while the window is open.
- APM installation, executing runs, providers and pull request actions.
- macOS.
