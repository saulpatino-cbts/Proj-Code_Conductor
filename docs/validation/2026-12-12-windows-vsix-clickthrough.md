# Installed VSIX click-through — Windows, 2026-12-12

## Scope

- **Host:** VS Code **1.150.0** (commit `c1c08d4bc3`), Windows 11 ARM64, Node.js 26.15.0 on `PATH`.
- **Package:** a VSIX built locally from `main` at `2d5781b` with the test publisher `local-clickthrough`, then a VSIX built from this change.
- **Profile:** a separate VS Code window with its own user-data and extensions folders, Workspace Trust off for the trusted runs, and a Code Conductor home pointed at a scratch folder with `CODE_CONDUCTOR_HOME`.
- **Workspaces:** two unrelated scratch Git repositories, `repo-a` and `repo-b`, neither with Code Conductor configuration.
- **Input:** keyboard through the Command Palette and the tree views, plus screenshots of that window only. Synthetic mouse clicks did not register in this setup, so the view-title Refresh buttons were not exercised.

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

## Not covered

- A failed or cancelled task in a real window. `tests/vscode/task-lifecycle.test.ts` covers these with mocks.
- The view-title Refresh buttons, the mouse in general, and Restricted Mode on this host. The Overview's Restricted Mode screenshots for #138 were taken on this host with an earlier build.
- A multi-root workspace in a real window.
- Doctor and signed-in, healthy or trusted client states.
- APM installation, executing runs, providers and pull request actions.
- macOS.
