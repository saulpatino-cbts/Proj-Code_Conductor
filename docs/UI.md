# VS Code cockpit

Architect Code Conductor v0.1 uses a thin VS Code extension rather than a replacement chat interface.

## Activity Bar views

Four views. Every row either opens the file it comes from, opens a run's summary, performs that run's next action, or shows sign-in guidance; the short label is the gist and the tooltip is the whole story.

- **Overview** — what the selected repository needs from you, first: the repository and whether the workspace is trusted (Restricted Mode links to Manage Workspace Trust; a multi-root workspace asks you to select the repository), one-line **Workstation** and **Policy** summaries, **Needs you** (each recent run that has a blocker or a missing decision, named first with its state after it, such as `<run>  Incomplete · open the run summary`, followed by its next actions, newest run first; the first five, then a count pointing to Runs; **Plan your first task** before the first run), and the latest run. It is built from the rows of the other three views, so they cannot disagree. The summaries come before Needs you, so a long list cannot push them out of sight. A run's row leads with the run, so two runs in the same state stay distinct in a narrow sidebar; its state is in the description, and every row's screen-reader label is its label and description: no state is shown by colour or icon alone. No row approves anything.
- **Runs** — the last 25 runs associated by canonical repository path with the selected workspace, from `~/.code-conductor/runs` (or `CODE_CONDUCTOR_HOME`), newest first, each labelled with its start time and then its objective (`12-15 09:30 · Document the…`), with the decision as its description: the time leads, so runs with similar objectives stay distinct in a narrow sidebar, where the description is cut first; the tooltip keeps the whole objective. Each run row's inline **Show Next Actions** button is an icon. A run expands into its decision, each assignment (role, client, status, recommendation, blocking findings; **needs a person** when the runtime recorded that it does, with its start and end times in the tooltip), each gate, the agent branch's **Head** commit as the runtime last checked it, the approvals with when each was requested and decided, and its next actions. Runs recorded before these fields existed say **not recorded** instead of guessing; clicking a next action performs it (opens the worktree in Source Control, starts a read-only `ccon` command in a task terminal, or shows the exact command to copy; nothing pushes, signs in or starts a provider from the view, [`NATIVE-INTERFACES.md`](NATIVE-INTERFACES.md)). Clicking the run opens its summary as a read-only Markdown document: decision, assignments, gates, next actions, findings, risks, what the agents did not verify, worktrees and approvals. When `ccon pr --create` opened a draft pull request for the run, a **Pull request #N** row and its **Checks** row open it on GitHub. Each click first checks that the selected repository's GitHub `origin` is the pull request's repository, in a trusted workspace; the row never says the pull request is open, merged or passing. **Review in Source Control** opens a worktree only when its `.git` file points into the selected repository; otherwise the Git commands are offered to copy. **Re-plan from this objective**, the last row of a run, plans a new run from its recorded objective, risk and specializations: you review (and can edit) the objective and confirm the risk, then a dry `ccon run` records the plan, as **Plan a Task** does. Nothing is executed; a run recorded for another repository is refused. Title buttons: **Plan a Task**, **Refresh**. With no runs, the view says how a run works and offers **Plan a Task**.
- **Workstation** — what this machine has, from cached discovery: **AI clients** (installed, not found, manual platform, or, on Windows, found only as a batch wrapper such as npm's `codex.cmd`, which Code Conductor cannot start without a shell and does not count as installed; click for the official sign-in guidance; installed never means signed in or trusted, which **Doctor** checks), **Tools** (required ones in red when missing), **Gate profiles** (each profile's gates and whether they block; click opens `config/gates.yaml`) and **Packs** (APM dependencies, lock, own skills, targets; click opens the file; with the knowledge setting on and an `apm.yml` present, **Related knowledge** lists the notes that declare `apm.yml` as a source). Pack catalog discovery and selection validation are explicit on-demand commands; no catalog request occurs at activation. Optional **Knowledge**, shown only with the knowledge setting on, expands to Browse/Connect and **Set up an empty vault** and, while connected, **Find knowledge by source**, **Search note text** and an explicit Disconnect action that forgets only the repository-scoped connection and preserves notes. Pack audit/preview actions are offered only when cached discovery and host support permit them; unavailable states explain the missing prerequisite. The same holds from the command palette: when cached discovery did not find APM, **Preview Pack Projections**, **Plan Pack Install**, **Apply a Saved Pack Install Plan** and **Audit Packs** explain how to install it and refresh, and open no terminal. **Plan pack install** and **Apply a saved plan** (with how many saved plans are applicable, blocked or outdated: computed against an `apm.yml`, `apm.lock.yaml` or `.gitignore` that has since changed) appear under Packs on trusted local Linux, also before a repository has APM files; planning offers Add, Update or Remove according to what `apm.yml` declares, a finished plan opens its read-only review, and applying continues in a terminal where you type the confirmation code. In a multi-root workspace with no selection, Workstation and Policy offer **Select Repository**, and the status bar item says **Conductor: No repository selected** and opens the same picker. With no folder, the views explain how to open one. Title buttons: **Doctor**, **Refresh Local Discovery**. In Restricted Mode the view shows one **Restricted Mode** row that opens Manage Workspace Trust; the title buttons stay, and Doctor explains that the workspace must be trusted first and starts nothing.
- **Policy** (collapsed by default) — **Roles** with their stance, preferred clients and the rules rendered into their prompts (click opens `config/roles.yaml`), **Risk classes** (which roles each needs, and which need human approval), **Billing** (subscriptions only, or separately billed API allowed) and the decision register.

## Commands

Refresh local discovery, refresh runs, Doctor, repository validation, task planning (objective and risk class, with each class explained), the decision register, on-demand APM catalog discovery and selection validation, and the internal commands the views use (open run summary, perform next action, open configuration file, sign-in guidance). Execution remains in the Architect Code Conductor CLI and official vendor clients: `ccon run … --execute` runs in a terminal, where each consequential step asks for approval. Terminal output, source control, diffs, GitHub PRs, and native agent sessions stay in their existing VS Code surfaces.

## Deliberate non-features

- no custom multi-model chat window
- no credential entry/storage UI
- no secret display
- no attempt to mirror GitHub's PR UI
- no paid-client execution from extension activation

## Repository selection and refresh

Multi-root workspaces require **Architect Code Conductor: Select Repository** before scoped
commands or run navigation. Foreign, legacy and missing-repository manifests are
excluded from the selected repository; their local records remain available via
the CLI. Repository association is never inferred from an objective.

Adding or removing a workspace folder takes effect without a reload: the views,
the status bar and the APM file watchers follow the open folders. Removing the
selected repository drops its runs; if one folder remains it is used, otherwise
**Select Repository** is offered again. A removed folder that is added back later is
not selected again silently.

A command that needs a repository never does nothing: with no folder open it says
so, and in a multi-root workspace it offers **Select Repository** and continues once
one is picked.

Extension-launched task completion refreshes Runs and open read-only summaries.
Task events are correlated by the extension-generated launch ID, so cloned
execution wrappers do not leave a completed task displayed as running.
The last task process outcome is shown separately from run readiness. A task
ending without an exit status is unverified/cancelled, never successful. A task
ended with Ctrl+C in its terminal is shown as cancelled: the task bootstrap exits
130 on SIGINT (without it, a POSIX terminal reported the signal death as exit 0,
which showed as succeeded), and Windows' `STATUS_CONTROL_C_EXIT` is read the same
way. Ctrl+C at an approval prompt is a denial, not an interrupt: the CLI records it
and the task shows the CLI's own result. When
several tasks run in one repository, the worst outcome (failed, then cancelled,
then succeeded) is shown once the last one ends.

**Plan a Task** runs a dry `ccon run` (without `--execute`): it saves the plan and a
`run.planned` event, so the run appears in Runs as "Planned only · nothing was
executed". It starts no gates, worktree or model. A run's action rows carry the
action's identity; if the run changed since the list was shown, the row or picker
asks you to refresh and choose again instead of acting on a different action.

The Workstation **Packs** row follows changes to `apm.yml`, `apm.lock.yaml` and
`.apm/` in each workspace folder without a refresh. A malformed
`.code-conductor/config.json` does not stop activation: the status bar says
"Conductor: Configuration error", views that read configuration show one row naming
the file, and clicking either, or the Overview's Refresh, reads it again.
Configuration links show effective values from the policy loader, including
packaged defaults and allowed preferences, with source paths and SHA-256 hashes.
They create no repository files.

Installed-VSIX click-throughs on Windows covered task outcomes including
cancellation, repository switching and packaged-default navigation in an unrelated
empty repository ([evidence](validation/2026-12-12-windows-vsix-clickthrough.md)).
The same build passed planning, Runs refresh and configuration-error recovery on
a second host, Linux arm64 under WSL. Still required: an open summary refreshing
when its run changes, checked in a window, and macOS.

## Execution overview

Runs show the stored assignment dependencies, provider, surface and authority.
The summary includes a dependency table and plain-text evidence references.
Recorded pre-action approvals appear under **Approvals** (first 50 per run) as
`action → recipient` with status and times: approved, denied, missing, expired or
changed. They are evidence only; each row opens the run summary and none can
approve, retry or perform anything. Approvals are given only in an interactive terminal.
Stored tool/test references also appear under **Stored gate evidence** (first 50
per run), opening read-only plain text bound to the selected trusted repository.
The viewer verifies the evidence ID/source/digest against the manifest and reads
only the fixed private capture locations, never evidence-supplied URIs. It shows
manifest gate verdicts; capture-header exit metadata cannot set the verdict.
Modified, missing, duplicate, truncated and legacy combined-digest captures remain
unavailable without deleting their files. See [stored output](GATE-PROFILES.md#stored-output-and-the-summary-mode-94).
Reopening revalidates cached documents. A separate 150 ms coalesced capture watcher
refreshes open evidence documents without rescanning run manifests or polling.
No workflow designer or new scheduler is introduced. Agent-controlled Markdown
is escaped; journal observations cannot create commands or execution authority.

The runtime records `assignment.started` immediately before approved provider
execution and deterministic validation. Existing result and completion events
remain authoritative for outcomes. New event metadata uses version 1; old
manifests and journals remain readable, with absent observations shown honestly.
A recent start is an observation, not a heartbeat. After five minutes without a
result, a one-shot timer changes its display to unknown/stale. No polling or
provider process is used. Local manifest/journal changes trigger a 150 ms
coalesced refresh, including runs initiated outside the extension.

A partial execution with no final decision is incomplete. The cockpit refuses a
green display when results, mandatory human approval or blocking findings
contradict a stored ready claim. New native gate results retain their effective
blocking/advisory policy. A green display requires a passed blocking gate and no
failed or skipped blocking gate; failed advisory gates alone do not override it.
Legacy records remain readable, but unknown blocking policy displays
`human_required` instead of inferring readiness from a name or a passing advisory
check. Gate rows in the summary label this distinction. Recorded approvals are
historical evidence and never authorize a new action.
An assignment with an explicitly failed, blocked or cancelled prerequisite is
shown as blocked rather than waiting. A recent start observation that conflicts
with that terminal prerequisite is labeled unknown, not as live progress.

Run enumeration reads at most the latest 1,000 record directories per refresh
and displays up to 25 matching runs. A visible limit notice explains older-record
lookup. Malformed, oversized and missing-repository records are counted as
unassociated/unavailable, and inaccessible stores show an actionable diagnostic.

## Optional knowledge navigation

Knowledge is off by default ([ADR 0023](adr/0023-optional-knowledge-layer-via-obsidian-cli.md)).
Turn on **Code Conductor › Knowledge: Enabled** (`codeConductor.knowledge.enabled`) in your
user settings to use it; a repository's workspace settings cannot turn it on. While it is
off, Workstation has no **Knowledge** row, a run has no **Related knowledge** row, the
knowledge commands are not in the Command Palette, and running one only says how to turn
it on. Code Conductor works the same without Obsidian.

With it on, **Set up an empty vault** (Workstation → Knowledge, shown until a vault is
connected) or **Set Up Knowledge Vault** creates the layer. Install Obsidian with the 1.12.7
or later installer, open an empty folder as a vault, keep its folder name as the vault
name, turn on Obsidian's command line interface, and leave Obsidian running. Then choose that folder. The `obsidian`
found on PATH is shown in the preview and only that file is run; one inside the repository
or another workspace folder, owned by another user, or writable by other users, is refused. Code Conductor shows the full text of the
three notes it will create under `Code Conductor/<repository>/` and asks once. Approving
runs only the Obsidian CLI's `version`, then, for each of three notes, a check that the vault
name points at that folder and a `create` without overwrite. Each note is read back and
compared, and the vault is then connected. Declining, a vault that is not empty, a vault
Obsidian knows at another folder, turning the setting off, or any mismatch writes nothing
more and names the notes created, and any note that exists but was not verified.

**Knowledge** in Workstation, **Browse Knowledge**, and **Related knowledge** on a
run use an explicitly connected existing vault folder. **Connect Knowledge Vault**
stores non-secret connection paths only; it performs no scan. Browsing indexes
on demand and filters metadata to the selected repository. Run navigation matches
only declared run identifiers and copies no private execution content.

A chosen note offers **Open a source** when it declares any:
- a repository file opens in the editor, inside the repository with no symlinks, and labelled stale when it changed;
- a GitHub issue or pull request opens on GitHub, from the note's identifier matched to the repository's `origin`;
- a run opens its read-only summary when it is recorded for this repository.

**Find Knowledge by Source** lists the declared sources and then the notes for one of them.
**Find Knowledge for Active File** does the same for the repository file open in the editor.
Source states (`locally_matched`, `stale`, `broken`, `unverified`) are shown with what each
means and are never semantic verification.

**Disconnect Knowledge Vault** forgets the connection; it deletes no notes.
Opening a note rechecks its hash, source/edge states, repository and connection
before navigation. Native editor is the default. An unavailable Obsidian client or
URI-ambiguous filename falls back to the editor. Notes and their source references
never grant execution authority.

Indexing currently supports trusted, local Linux extension hosts only. Windows,
macOS, WSL/SSH/remote and virtual hosts are explicitly unsupported for indexing;
URI unit tests do not establish installed-client validation on those hosts.
See [Obsidian integration](OBSIDIAN-INTEGRATION.md) for schema, limits and evidence.

## Optional pack inspection, preview and audit

**Inspect Pack Provenance** opens a repository-bound, read-only text snapshot of
manifest/lock SHA-256 hashes, declared references, exact locked commits, versions,
targets and recorded projection paths. Matching a reviewed GitHub mirror pin is
shown as locked; absent or foreign/mismatched sources remain declared or mismatch.
Malformed, symlinked and oversized metadata produces a diagnostic.

Each pack row compares the deployed files with the SHA-256 hashes the lock records
for them (`deployed_file_hashes`) and says `files match the lock`, `N file(s)
differ from the lock` (with a warning icon) or `no recorded hashes`. When the check
limit is reached or some deployed files have no hash, it says how many it checked
and why the rest were not compared, never `match`. The comparison never follows a
symlink and is bounded (1,000 files and 64 MiB per refresh, 1 MiB per file).
**Inspect Pack Provenance** lists each changed, missing or unsafe file and how to
remediate: restore it from version control, or plan Update or Remove, which blocks
on modified files instead of overwriting them. This is a content comparison, not
an audit.

**Audit Packs** invokes `ccon apm-audit .` only on request in a trusted local or
WSL workspace; on any other remote (SSH, Dev Containers, Codespaces, tunnels, the
web server) the **Audit** row and the command say why and start nothing. It requires APM 0.40.0 and resolves the executable from absolute PATH
entries only. On local Linux or WSL with bubblewrap it runs the same sandboxed
audit an apply uses, with the reviewed pack policy and the repository mounted
read-only, so a repository needs no `apm-policy.yml` of its own. Elsewhere it
requires the repository's own `apm-policy.yml`, says the audit is unsandboxed,
and starts nothing when the file is absent. No APM process starts to populate the
view. The **Audit** row shows the newest passing audit recorded for this
repository by an apply (from the owner-private evidence under
`<conductor home>/apm-install`): `last passed <day> · files unchanged`, `last
passed <day> · N file(s) changed since`, `last passed <day> · not all files
compared`, or `no current passing audit`. A later apply left for inspection voids
an earlier pass, and a standalone **Audit Packs** result is shown in the terminal,
not recorded. A lock, matching pins or an earlier passing audit never
grants current integrity, provider authorization or runtime readiness.

**Preview Pack Projections** selects reviewed public packs and starts an explicit
write-isolated Linux task to download/materialize Codex projections, audit the
staged project and compare exact files/hashes against this repository. It rechecks
trust and repository selection after the picker. The terminal JSON names
conflicts and limits the result to selected pack projections; it does not claim
a complete native installation diff or grant installation approval.

**Discover APM Pack Catalog** explicitly runs the bounded
`ccon apm-catalog --repo <workspace>` read-only catalog request in a visible task
terminal. **Validate APM Catalog Selection** accepts one compound version ID
copied from that output and explicitly runs the CLI's `--select <id>` membership
and package-metadata validation. Both require a selected trusted repository.
Catalog output is candidate metadata; it does not establish a signature, audit,
trust, installation state, approval or runtime eligibility. Neither command
installs packages, edits APM files, or invokes providers, MCP servers or hooks.
No catalog request runs on extension activation. If the bundled CLI is missing,
the command reports the existing visible runtime-unavailable error rather than
falling back to another executable.

Installation/update/removal and metadata/local-source merging remain separate.
See [APM workflows](APM-WORKFLOWS.md).

## Recorded plan review

The run's **Plan details and approval boundaries** row opens its read-only
summary. It shows stored requested specializations, acceptance criteria and
constraints, each assignment's stance/billing lane/provider/harness/surface, and
recorded provider results separately from the chosen assignment. Billing lanes
are planned channels, not authenticated accounts or permission for API spending.

New plans carry an optional version-1 `planReview` snapshot: requested or
objective-derived routing specializations, the provided adapter-inventory set's
membership for configured harnesses, and a read-only gate command/prerequisite
preview from the original repository. It records no authentication or trust.
Absent inventory is `not_checked`; membership does not establish sign-in, health,
workstation permission or subscription billing. Manual/platform surfaces may not
require a local client, regardless of inventory membership.

A gate preview records detected/explicit profile selection, command/args, resolved
executable/interpreter prefix when found, configured blocking policy, timeout and
missing prerequisites. It runs no gate, starts no provider and grants no approval.
Snapshot discovery is bounded to 2,000 directory entries and depth 12; a limit
refuses the whole preview instead of presenting a partial detected plan.
Missing prerequisites prevent execution and count as blocking at run time even
for advisory checks. Unavailable/over-limit previews are labeled unrecorded.
The original-repository preview may differ from the eventual builder worktree.

Legacy manifests lack these historical snapshots. The view labels those gaps
rather than recomputing a historical plan from today's configuration.
Exact deterministic commands and prerequisites are resolved by the runtime in
the validation worktree before the terminal's action-specific approval. Existing
gate results are outcomes, not proposed future commands. Current readiness must
be checked through Doctor/official clients and runtime safeguards.

The summary explains D-059 approval boundaries and R3/R4 human decisions. It does
not replay historical approvals, schedule deployment, start a client or modify
the plan. Changes require the supported CLI/configuration re-planning path.
