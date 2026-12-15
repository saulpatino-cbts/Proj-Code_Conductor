# #254 and #265: activation timing, Runs and knowledge walkthrough, narrow sidebar, themes and keyboard (2026-12-15)

Status: **COMPLETE_VERIFIED on Linux** for the criteria listed below. The screen-reader criteria of both issues moved to [#285](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/285), together with #142's NVDA pass (owner decision, 2026-12-15).

## Setup

- VS Code 1.150.0 (commit `c1c08d4bc39acf595a956a93846b9cd257d466af`), Linux x64, under Xvfb at 1400×900, driven through Playwright's Electron API. Every step below happened in the real workbench of an installed VSIX. Nothing was mocked inside VS Code.
- The extension was installed from a VSIX with `code --install-extension` into a separate extensions folder and profile.
- The repository was an unrelated Git repository (a README only), with no APM, no `apm.yml` and no Obsidian. `HOME` and `CODE_CONDUCTOR_HOME` were scratch folders, and `~/.code-conductor/config.json` was `{"version":1}`.

| Build | Used for | VSIX SHA-256 | `dist/extension.js` SHA-256 |
|---|---|---|---|
| `91e418a` (equal to main `71e2b82` for the extension) | Activation timing | `046ae387bbe2f3ab5444299c3b76764886b6f5c55a587dba74cd96092e4284ef` | `42909755b8737baa50e271adb7d33bb9d6eb1c6fcce4ba656195122a792a516e` |
| This branch, with the fixes below | Runs, knowledge, themes, widths, keyboard | `12bba48696a0bfc1d6464d25d3994ba0307d5c72ceeb7a62901db2aa8c8f6f87` | `e619189591b7437562ca5071cabb55b06c8b87897af4e38a5a33ad8fb47d9df9` |

`dist/ccon.js` was `dc9d6f34383d9b400700329b72e98fa80ab6d7b6c19dfc09cb7f0e8f1cf3918e` in both builds.

## #254 criterion 1: activation time against the lazy-startup budget

The budget ([ADR 0008](../adr/0008-thin-vscode-client-and-lazy-startup.md), [WORKSTATION-VALIDATION.md §10](../WORKSTATION-VALIDATION.md)) is:
- a warm start activates in under 250 ms and starts no child process;
- a first run, or a start after a configuration change, adds only the 16 PATH `which` probes.

The activation time is the **Running Extensions** row (Developer: Show Running Extensions). `which` was a logging shim on `PATH`. After each start, the process tree of that VS Code instance was searched for `ccon`, `apm`, `claude`, `codex`, `kiro`, MCP, `which`, `bwrap` or `node` children.

| Start | Activation | `which` probes | Child processes started by Code Conductor |
|---|---|---|---|
| Restricted Mode (untrusted) | 136 ms; again 80 and 89 ms | 0 | none |
| Granting trust in that window | — | 16 | none left running |
| First trusted start (workspace state cleared) | 295 ms | 16 | none |
| Warm starts 1–3 | 108, 79, 73 ms | 0 | none |
| After a configuration change (an invalid `{}`) | 266 ms | 16 | none; status bar said **Configuration error**, and activation was not blocked |
| Warm start after that | 89 ms | 0 | none |
| After a configuration change (valid) | 299 ms | 16 | none |
| Warm start after that | 97 ms | 0 | none |

**Met.** Every warm start was under 250 ms and probed nothing. The first run and each start after a configuration change added only the 16 probes, and no start launched a child process. `{}` without `"version": 1` is refused by design.

## #254 criterion 2: the Runs view in an installed VSIX

### Fixtures

Four run records were written to `CODE_CONDUCTOR_HOME/runs` for the test repository. Each was validated against the `RunManifest` contract before use. They are synthetic: no agent ran. Their IDs follow the runtime's `CC-YYYYMMDDHHMMSS-xxxxxxxx` format, and their objectives differ only in their last word, as #265 asks.

| Run | State | What it records |
|---|---|---|
| 09:00 | planned | a builder and a reviewer, no results |
| 09:10 | awaiting approval | the builder `awaiting_external`, `human_required`; one `local_execution` approval with status `missing` |
| 09:20 | failed | the builder `failed`; a blocking `typecheck` gate failed; merge decision `changes_required`; a worktree with base and head |
| 09:30 | ready with a pull request | both assignments completed; gate passed; approval `approved` with request and decision times; merge decision `ready`; a `pull_request.created` journal event for `example-org/example-repo#7` |

### What the view showed

Each row is given as its accessible name, the text VS Code gives a screen reader: the label, a comma, then the description.

- **Ready with a pull request:** `Decision: ready, Gates passed and the reviewer recommends ready. A person decides the merge.`; `builder · OpenAI Codex, completed · review`; `reviewer · Claude Code, completed · ready`; `gate · typecheck, passed · blocking`; `Head · ccon/…/A1, ffffffffffff · base eeeeeeeeeeee`; `Approvals, 1 approved`; `Pull request #7, example-org/example-repo · opened as a draft · origin checked on open`; `Related knowledge`; `Re-plan from this objective, plans only · nothing is executed`. Hovering **Pull request #7** said that the link never says the pull request is open, merged or passing.
- **Failed:** `Decision: changes_required, A blocking gate failed.`; `builder · OpenAI Codex, failed · changes_required`; `reviewer · Claude Code, blocked · A1 (failed)`; `gate · typecheck, failed · blocking · tsc exited 2`; the Head row; the next action `builder (codex) failed, terminal`; Re-plan last.
- **Awaiting approval:** `Decision: incomplete, execution observed; no final decision` (UI.md defines a partial execution with no final decision as incomplete); `builder · OpenAI Codex, needs a person · awaiting_external · human_required`; `reviewer · Claude Code, waiting`; `Approvals, 1 of 1 not approved`; the next action `Approve local_execution in an interactive terminal, terminal`; Re-plan last. No row approves anything.
- **Planned:** `Planned only, nothing was executed`, with the plan details and Re-plan.

**Re-plan, by keyboard:** Enter on **Re-plan from this objective** opened an input box holding the recorded objective. Enter kept it. The risk picker listed `R1, recorded for this run` first, with the placeholder `Risk class · specializations kept: typescript`. Enter started a dry `ccon run` in a task terminal. A new record, `CC-20261215120646-24258fd3`, appeared with the same objective, risk R1, specializations `["typescript"]` and **0 results**: it was planned, not executed.

### Findings, fixed in this change

- **F1. The run row's inline action was drawn as text over the run.** `codeConductor.nextActions` is an inline row action with no icon, so VS Code drew its title, "Architect Code Conductor: Show Next Actions for Run", over the hovered or focused run's label. The command now has an icon (`$(arrow-circle-right)`), and a test fails if any inline row or view-toolbar action lacks one.
- **F2. Runs with similar objectives looked identical.** At the default sidebar width (about 300 px), all four runs read "Document the purpose of the repo…". VS Code cuts the description first, so the decision and start time were not visible. Only the icon told them apart, and the planned run and the awaiting-approval run shared none of that text. A run row's label now starts with its start time (`12-15 09:30 · Document the…`). The objective is cut so the label stays within the 72-character budget, and the description keeps the decision. The tooltip still holds the full objective. The Overview's **Latest run** keeps the objective without the time, and a run ID without a timestamp keeps the bare objective. A new test pins this.

Both tests fail without the fix (checked by stashing the source changes).

## #254 criterion 2: the knowledge layer

There is no Obsidian app in this Linux container. For **Set up an empty vault**, a stand-in `obsidian` executable on `PATH` answered exactly the calls the extension makes (`version`, `vault=<name> vault info=path`, and `vault=<name> create path=… content=…`) and wrote the files. **This proves the extension's side of setup, not Obsidian's.** Every other step reads the vault directly, as the shipped code does, and used no stand-in.

| Step | Observed | As documented |
|---|---|---|
| Off (default) | Workstation had no **Knowledge** row; the palette listed no knowledge commands | yes |
| Turn on (user setting) | Without a reload, seven knowledge commands appeared and Workstation showed **Knowledge, optional · not connected** with **Connect / browse knowledge** and **Set up an empty vault** | yes |
| Set up an empty vault | Folder picker; a Markdown preview of the three notes; a modal **Create 3 notes in the Obsidian vault "vault254"?** with the plan digest. Approving ran `version`, then for each note a `vault info=path` check followed by a `create`. Three notes were created under `Code Conductor/u254repo/`, and the toast said "Created 3 notes in "vault254" and connected the vault for this repository." | yes |
| Browse | `Local knowledge: 3 notes; 0 excluded/unavailable items`; each note with its kind and source state (`Project overview, project · locally_matched`, `Runs and lessons, lesson · unverified`, `Decisions, decision · no verified source`). A note offered **Open in editor**, **Open in Obsidian** and **Open a source**, under the placeholder "Knowledge is navigation; it grants no execution authority." | yes |
| Open a source: a file | `README.md, file · locally_matched, the local file matches the SHA-256 the note recorded` opened README.md in the editor | yes |
| Open a source: a run | After the user added the 09:30 run to the lessons note's `sources`: `…, run · unverified, a run reference; it is not readiness evidence` opened that run's read-only summary | yes |
| Find by source | Listed README.md (1 note) and the run (1 note); choosing README.md listed Project overview | yes |
| Search note text | "lessons" found **Runs and lessons**, and "overview" found **Project overview**, each with a text excerpt | yes |
| Related knowledge on a run | A command row that opens Browse filtered to the run | yes |
| Disconnect | "Knowledge disconnected. No notes were deleted."; all three notes still on disk; Workstation back to **not connected** | yes |
| Turn off | The Knowledge row and the palette commands disappeared again | yes |
| Connect an existing vault | Two folder pickers (vault, then an allowed folder inside it); "Knowledge connected. Browse to index explicitly. No notes were created or uploaded." Choosing the vault root as the allowed folder was refused: "Select an existing non-symlink vault and a contained non-hidden folder." | yes |

## #254 criterion 3 and #265: keyboard

Keyboard only (no pointer), recording the focused element after every key:

- **Runs:** **Focus on Runs View** focused the tree. Home, ArrowDown, ArrowUp and End moved between rows. ArrowRight expanded a run and then moved into its first child; ArrowLeft collapsed it. Enter on **Related knowledge** and on **Re-plan from this objective** ran each, and Re-plan was completed with Enter alone (above).
- **Workstation knowledge:** Every Knowledge row was reached with ArrowDown after ArrowRight expanded **Knowledge**. Enter on **Search note text**, **Browse related knowledge**, **Find knowledge by source** and **Disconnect knowledge vault** ran each one. In the pickers, Enter on a note and then on **Open in editor** opened `Project overview.md`; **Open a source** then Enter opened `README.md`.
- **Connect Knowledge Vault**: typing a path into each folder dialog and pressing Enter once accepted it.

Screen-reader announcements were not checked here; see [#285](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/285). The accessible names above are what VS Code exposes to one, not what one said.

## #265: narrow sidebar and themes

The Runs view, with every run expanded, was captured at the default width (about 300 px) and at 220 px. The themes were Default Dark Modern, Default Light Modern, Default High Contrast, and (narrow only) Default High Contrast Light. The screenshots are cropped to the sidebar and hold no personal paths, tokens or account names:

| | Normal width | Narrow (220 px) |
|---|---|---|
| Dark | [runs-dark-normal.png](2026-12-15-issue-254-265-screenshots/runs-dark-normal.png) | [runs-dark-narrow.png](2026-12-15-issue-254-265-screenshots/runs-dark-narrow.png) |
| Light | [runs-light-normal.png](2026-12-15-issue-254-265-screenshots/runs-light-normal.png) | [runs-light-narrow.png](2026-12-15-issue-254-265-screenshots/runs-light-narrow.png) |
| High contrast | [runs-high-contrast-normal.png](2026-12-15-issue-254-265-screenshots/runs-high-contrast-normal.png) | [runs-high-contrast-narrow.png](2026-12-15-issue-254-265-screenshots/runs-high-contrast-narrow.png) |
| High contrast light | — | [runs-high-contrast-light-narrow.png](2026-12-15-issue-254-265-screenshots/runs-high-contrast-light-narrow.png) |

Also: [Workstation with Knowledge connected](2026-12-15-issue-254-265-screenshots/knowledge-workstation-connected.png).

- With F2, each run stays distinct at 220 px by its start time, in every theme.
- Every state has its own icon shape (check, warning, cross, person, empty circle) and a state in words. In the high-contrast themes no state depends on colour.
- With F1, the hovered run shows a small arrow icon instead of covering text.
- Long child labels are cut with an ellipsis, and their full text is in the tooltip and the accessible name.

## Not verified

- Any screen reader announcing these rows: [#285](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/285).
- Windows and macOS: knowledge indexing is local-Linux only by design. A macOS click-through is #262.
- A real Obsidian app: setup used a stand-in CLI, so Obsidian's own `create` and its vault registry were not exercised. **Open in Obsidian** was not clicked.
- The run records were synthetic, so no agent produced the failure, approval or pull request.
- JAWS; VS Code versions other than 1.150.0.
