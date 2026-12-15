# Live VSIX smoke of the pack workflow — Linux, 2026-12-15 (#249)

## Scope

The live installed-VSIX check that #142 requires before any release claim about the
pack workflow (#249). Earlier, the **Packs** rows were checked with mocked VS Code tests
and through the inventory text, not in a live window. This run drove a real VS Code
window through each acceptance criterion of #249.

- **Host:** VS Code **1.150.0**, commit `c1c08d4bc39acf595a956a93846b9cd257d466af`,
  Linux x64 (Ubuntu 24.04 container). This is the official stable archive, run under
  Xvfb with a clean user-data folder and extensions folder.
- **Extension:** a VSIX packaged from `main` at `3a48449` with
  `scripts/package-vscode.mjs`. It used a placeholder publisher ID, so it was never
  published. Installed with `code --install-extension`.

  | File | SHA-256 |
  |---|---|
  | VSIX | `365193670b5da0bbbee9379d75bf9c9bd7fad4bf6cc0ff88ca576b17727d25ea` |
  | extension.js | `4506ebe9c644c2b2c919c8611c47d0920aa26d72d95755621c2e6bfbfc902f4a` |
  | ccon.js | `5860ab294b8ad4862f19755d1b4f6cfc4b266662e5106f2b426c329d81aa126d` |

- **Tools:** APM 0.40.0 (`bd170df`) and bubblewrap 0.9.0. A private Code Conductor home
  and APM home. **Code Conductor › Knowledge: Enabled** was on.
- **Process log:** `apm` and `bwrap` were reached through two logging wrappers on `PATH`.
  Each appended one line per start to a log outside the repository, then ran the real
  executable unchanged. The log shows whether a step started APM or bubblewrap. A start
  inside the sandbox cannot write the log, so it shows only the outer `bwrap` line.
- **Repository:** a new Git repository holding only `apm.yml`, with
  `targets: [claude, codex]`, `apm: []` and `compilation: { source_attribution: true }`.
- **Unsupported host (step 16):** the same VS Code commit served through its built-in
  web server, `code serve-web` (server license accepted for this run), bound to
  `127.0.0.1` with a connection token. The extension host runs in the server, so the
  window is remote and not WSL, as with SSH, Dev Containers or Codespaces. The same
  VSIX (same SHA-256) was installed into the server with `code-server
  --install-extension`, and Playwright's Chromium drove the page. The repository was a
  copy of the one from steps 1–12, with the pack applied.
- **Driver:** Playwright's Electron launcher drove the window with the command palette,
  the **Workstation** tree, quick-pick rows, the modal's buttons, and keystrokes into
  the integrated terminal. Rows were read from the tree as shown. The driver scripts
  were scratch files and are not committed.

## Results

### 1. Plan, review, apply and audit one reviewed pack

| # | Step | Observed |
|---|---|---|
| 1 | Trusted window, nothing installed | **Packs** `none`: Orchestrator status, Discover public pack catalog, Validate catalog selection, Own skills `0`, Targets `claude, codex`, Related knowledge, Preview pack projections, Plan pack install, Apply a saved plan `no saved plan`, Audit `no current passing audit · run explicitly`, Pack provenance. **Refresh Local Discovery** and drawing the view started no APM or bubblewrap process. |
| 2 | **Plan pack install** → Add TypeScript | Plan `efae925f…` saved. Its read-only review opened (action, pinned reference, digest, APM 0.40.0, targets `claude, codex`, "not approved yet"). The repository was unchanged. **Apply a saved plan** showed `1 applicable · 0 blocked`. |
| 3 | **Apply a saved plan** → **Continue in terminal** → code typed | The modal said that continuing is not approval. The terminal showed the code `080d63`, which was typed. The apply exited 0 with audit status 0 and wrote its evidence record. |
| 4 | Rows after the apply | Pack row `locked · 97758f943688 · files match the lock`; Audit `last passed 2026-12-15 · files unchanged · run explicitly`. |
| 5 | **Audit Packs** | Sandboxed audit in the terminal: "All 37 check(s) passed", "No drift detected", `PASSED`. |
| 6 | **Connect Knowledge Vault**, then the **Related knowledge** row | The connect dialogs took a vault and a folder; "Knowledge connected… No notes were created or uploaded." The row listed the hand-written note that declares `apm.yml` (`pack · locally_matched`); **Open a source** → `apm.yml` (`file · locally_matched`) opened `apm.yml` in the editor. |
| 7 | **Inspect Pack Provenance** | Read-only `inventory.txt`: manifest and lock SHA-256, targets, last passing audit (plan `efae925fccb9`, the 141 files it changed unchanged since), locked commit, version 1.6.0, "138 checked, 0 changed, 0 missing, 0 unsafe or unreadable. A content comparison, not an audit." |

### 2. A hand-edited projection

One line was appended to `.claude/agents/typescript-test-engineer.md`.

| # | Step | Observed |
|---|---|---|
| 8 | Rows in a new window | Pack row `locked · 97758f943688 · 1 file(s) differ from the lock`, with a warning icon. Audit `last passed 2026-12-15 · 1 file(s) changed since · run explicitly`. |
| 9 | **Inspect Pack Provenance** | "1 of the 141 file(s) that apply changed differ since"; "138 checked, 1 changed"; `Changed: .claude/agents/typescript-test-engineer.md`; "Remediation: restore these files from version control, or plan Update or Remove for this pack. A plan blocks on modified files instead of overwriting them." |
| 10 | **Audit Packs** | Failed (exit 1); VS Code showed "task failed". The same audit from the bundled CLI reported hash drift and a modified file for that path: "2 of 37 check(s) failed". |
| 11 | **Plan pack install** → Remove TypeScript | Choices: Remove (`only files it deployed and that are unchanged`) and Add GitHub. The plan exited 2. The review said "**Blocked.** This plan cannot be applied" and listed the edited file under "Blocking conflicts". |
| 12 | Rows and saved plans | **Apply a saved plan** `1 applicable · 1 blocked`; the picker showed the Remove plan as `blocked · 1 conflict(s)`. |

The edit was then undone, and the rows returned to `files match the lock`.

### 3. Restricted Mode, a missing APM CLI and an unsupported host

| # | Step | Observed |
|---|---|---|
| 13 | Restricted Mode: an untrusted copy of the repository, new user-data folder | Status bar **Conductor: Restricted Mode**; Workstation showed one **Restricted Mode** row ("trust the workspace to discover clients"). From the palette, **Plan Pack Install**, **Apply a Saved Pack Install Plan** and **Preview Pack Projections** each showed "…requires a trusted local Linux or WSL workspace, APM 0.40.0 and bubblewrap.", and **Audit Packs** "Trust this workspace through VS Code before running Architect Code Conductor commands." No terminal opened. The process log stayed empty. |
| 14 | APM missing from `PATH`, then **Refresh Local Discovery** | Rows `Pack projection preview unavailable · APM CLI unavailable or not discovered`, `Pack install unavailable · APM CLI unavailable or not discovered`, Audit `… · APM CLI not discovered`. No plan, apply or preview row was offered. |
| 15 | The same commands from the palette, APM missing | **Audit Packs** started its task, which stopped with `ERROR apm.missing: APM executable must exist on an absolute PATH entry.` **Plan Pack Install** still offered its choices; choosing Add GitHub started the plan task, which stopped with "Preview requires APM 0.40.0 and bubblewrap on absolute PATH entries." The process log stayed empty. |
| 16 | Unsupported host: the `serve-web` window, untrusted, then trusted | Untrusted: one **Restricted Mode** row, and the commands refused as in step 13. Trusted: the rows showed the pack `locked · 97758f943688 · files match the lock`, `Pack projection preview unavailable · requires a local or WSL workspace` and `Pack install unavailable · requires a local or WSL workspace`. From the palette, **Preview Pack Projections**, **Plan Pack Install** and **Apply a Saved Pack Install Plan** each showed "…requires a trusted local Linux or WSL workspace, APM 0.40.0 and bubblewrap.", opened no terminal and started no APM process. **Audit Packs** is not gated: its row was offered (`run explicitly`), and the command opened its task and ran APM in the bubblewrap sandbox (`apm --version`, then `apm audit --ci … --no-fail-fast`). See F5. **Inspect Pack Provenance** opened without starting APM. |

## Findings

None of these breaks a safety property. F5 was fixed with the record; F1–F4 were fixed the same day in a follow-up change (see [Fixes for F1–F4](#fixes-for-f1f4)).

- **F1. An applied plan still counts as applicable.** After step 3, **Apply a saved
  plan** still showed `1 applicable` for the plan just applied. Choosing it is refused:
  the plan is recomputed, its digest no longer matches ("The plan changed since it was
  reviewed (now b5bab3ec9d63…). Review the new plan; nothing was written."). The count
  only says the plan was not blocked when it was computed.
- **F2. The plan's missing-APM message names preview.** With APM missing, planning stops
  with "Preview requires APM 0.40.0 and bubblewrap…", because planning shares the staging
  code with preview.
- **F3. Missing APM is gated in the rows, not in the palette.** The rows hide plan,
  apply and preview when discovery did not find APM, but the palette commands still run
  (step 15). Each stops in the CLI with an explanation and starts no APM process, which
  meets #249. Restricted Mode, by contrast, refuses before opening a terminal (step 13).
- **F4. A note without `edges` is excluded with a generic reason.** The first test note
  left out `edges`. The indexer requires the list, even empty, as the documented example
  shows. It excluded the note, and the only message was "No matching knowledge notes…
  1 excluded/unavailable items", which does not say which rule failed. With `edges: []`
  added, step 6 passed.

- **F5. Audit ran on an unsupported host. Fixed in the same pull request.** #249 asks
  that an unsupported host shows its explanation and starts no APM process. Preview,
  plan and apply met that, but **Audit Packs** had no host gate: on the `serve-web`
  window it ran `apm audit` in the sandbox, on the machine that holds the repository.
  The owner chose to refuse it. The **Audit** row and command now use the same remote
  check as preview (`remoteName` unset or `wsl`). Local macOS and Windows keep the
  audit: there the CLI runs the native audit with the repository's own
  `apm-policy.yml`, as documented. See [Rerun of step 16](#rerun-of-step-16-after-the-f5-fix).
- **Note on the process log in step 16.** Once per server start, the log also showed
  `bwrap --version` before any command. A run that logged each caller's parent showed it
  came from VS Code's built-in Copilot runtime (`copilot-runtime --headless`), not from
  Code Conductor.

## Rerun of step 16 after the F5 fix

A new VSIX was built from this branch (`npm run build`, then the same packaging
script). `ccon.js` is byte-identical to the first run; only `extension.js` changed.

| File | SHA-256 |
|---|---|
| VSIX | `a093f61f1ff38d7b530c00f334aa3ce5f8de58ddf3b7ce3d564835713c56eb05` |
| extension.js | `9516810c5b1082326a969005c73699211e487e3e07df7280b9d3e0e460ddb081` |
| ccon.js | `5860ab294b8ad4862f19755d1b4f6cfc4b266662e5106f2b426c329d81aa126d` |

| # | Step | Observed |
|---|---|---|
| 16a | `serve-web` window, trusted: rows | `Pack projection preview unavailable` and `Pack install unavailable`, each `requires a local or WSL workspace`; **Audit** `no current passing audit · requires a local or WSL workspace`, with no command. |
| 16b | The palette commands | **Preview Pack Projections**, **Plan Pack Install** and **Apply a Saved Pack Install Plan** as before. **Audit Packs** showed "Pack audit requires a trusted local or WSL workspace; this remote host is not supported. No APM process was started." No terminal opened. The process log held only the Copilot runtime's `bwrap --version` at server start. |
| 16c | Local Linux window (the step 1–12 profile, new VSIX installed) | **Audit** `last passed 2026-12-15 · files unchanged · run explicitly`; **Audit Packs** ran the sandboxed audit, which `PASSED`. |

## Fixes for F1–F4

Made after this run, with unit and VS Code host tests. F1 and F3 were then rechecked live
in the step 1–12 window with a VSIX built from the fix (SHA-256
`b42883b5712250752362cee4cd056d5c526f64931ccd3941720d472f6ca8e7b9`): with the applied Add
plan and the blocked Remove plan saved, **Apply a saved plan** read
`0 applicable · 1 blocked · 1 outdated`, and choosing the Add plan opened its review and
stopped with the outdated message. With APM removed from `PATH` and discovery refreshed,
all four palette commands showed the not-discovered message, opened no terminal and
started no APM process (the process log stayed empty). F2 and F4 were not rechecked live.

- **F1.** A saved plan whose `apm.yml`, `apm.lock.yaml` or `.gitignore` no longer has the
  bytes it was computed against is counted as **outdated**, not applicable. The plan's
  digest covers those hashes, so `--apply` would refuse it anyway. **Apply a saved plan**
  reads `N applicable · N blocked · N outdated`, the picker marks the plan
  `outdated · APM files changed since it was planned`, and choosing it stops after its
  review with "Plan again; nothing was written."
- **F2.** Planning with APM or bubblewrap missing now says "Planning a pack install
  requires APM 0.40.0 and bubblewrap on absolute PATH entries."
- **F3.** When cached discovery did not find APM, **Preview Pack Projections**, **Plan
  Pack Install**, **Apply a Saved Pack Install Plan** and **Audit Packs** refuse from the
  palette before any terminal opens: "The APM CLI was not discovered. Install APM 0.40.0,
  then run Refresh Local Discovery." Restricted Mode keeps its own message.
- **F4.** A note excluded for its `code_conductor` format is named with the rule it
  breaks, for example "project/note.md was excluded: code_conductor.edges must be a list
  of at most 32 edges; write edges: [] when there are none." The no-matching-notes
  message shows up to two such reasons. Sensitive and out-of-scope exclusions stay
  generic.

## Not covered

- **Other unsupported hosts.** Step 16 used VS Code's web server. SSH, Dev Containers,
  Codespaces and tunnels were not run; the same `packHostSupported` gate (`remoteName`
  unset or `wsl`) decides for them.
- Windows with WSL, macOS, and screen readers (Orca was covered in the
  [2026-12-10 run](2026-12-10-vscode-pack-apply-clickthrough.md#screen-reader-orca)).
- **Open in Obsidian** was offered on the note but not chosen: Obsidian is not installed here.
- The applied tree was not compared with native APM in this run; the 2026-12-10 runs did
  that for the same pack and targets.
