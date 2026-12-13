# Knowledge layer walkthrough

This walkthrough takes the optional Obsidian knowledge layer from an empty vault to linked,
navigable notes. Follow it to try the layer, or to check that it behaves as
[Obsidian integration](OBSIDIAN-INTEGRATION.md) describes. The last section records one
run of these steps against a real Obsidian install.

## Before you start

- **Obsidian:** Obsidian 1.12.7 or later, installed with its installer, with Settings →
  General → **Command line interface** turned on, so `obsidian` is on your PATH. Leave
  Obsidian running.
- **Vault:** an empty folder opened in Obsidian as a vault, keeping the folder name as the
  vault name. Keep it outside any synced or shared folder, or accept that what it holds is
  shared; see [What notes contain](OBSIDIAN-INTEGRATION.md#what-notes-contain-and-synced-vaults).
- **VS Code:** a trusted local Linux VS Code window on a repository. A Remote - WSL window
  counts as remote and is refused.
- **Setting:** **Code Conductor › Knowledge: Enabled** turned on in your user settings.

## Steps

1. **Set up the vault.** Run **Set Up Knowledge Vault** and choose the empty vault folder.
   - **Preview:** the full text of three notes under `Code Conductor/<repository>/`:
     *Project overview*, *Decisions* and *Runs and lessons*.
   - **Approve:** approve once. Code Conductor creates each note through the Obsidian CLI,
     reads it back, and connects the vault.
2. **Browse.** Run **Browse Knowledge**.
   - *Project overview* shows `README.md` as `locally_matched`.
   - *Decisions* shows `docs/DECISIONS.md` as `locally_matched`, with a `related_to` link to
     *Project overview*.
3. **Write your own note in Obsidian.** Create a note in the same folder with
   `code_conductor` metadata:
   - **Sources:** an ADR (a `file` source with its SHA-256), an issue (`owner/repo#n`
     matching the repository's GitHub `origin`) and a run identifier.
   - **Edges:** a `decided_by` link to the *Decisions* note, and a link to an id that does
     not exist.

   [Supported metadata](OBSIDIAN-INTEGRATION.md#supported-metadata) has the format.
4. **Go from the note to each source.** Browse to your note and choose **Open a source**.
   - The ADR opens in the editor.
   - The issue opens on GitHub.
   - The run opens its summary if it is recorded for this repository; otherwise Code
     Conductor says the reference is unverified.

   **Browse related notes** shows the `decided_by` link. The link to the missing id is
   broken and cannot be opened.
5. **Go from each source to the note.**
   - Open the ADR in the editor and run **Find Knowledge for Active File**.
   - Run **Find Knowledge by Source** and choose the issue.
   - On the run's row, choose **Related knowledge**.

   Each finds your note.
6. **Annotate.** In Obsidian, add a line to *Project overview*. Browse again: the note is
   still indexed, your line is kept, and **Search Knowledge Note Text** finds it. Code
   Conductor never rewrites a note.
7. **Change a source.** Edit the ADR in the repository. Browse again: your note's ADR
   source and its `decided_by` link show `stale`, never `locally_matched`.
8. **Rename.** Rename your note in Obsidian while it is selected in a picker. Opening that
   selection is refused, so refresh. Browsing again finds the note at its new name, with
   the same id and links.
9. **Open in Obsidian.** Choose **Open in Obsidian** on the renamed note. Obsidian shows
   that note. A note path with `&`, `#`, `?`, `%`, `+`, `=` or `;` opens in the editor
   instead.
10. **Disconnect.** Run **Disconnect Knowledge Vault**. The connection is forgotten and the
    notes stay.

## Recorded run, 2026-12-13

These steps were run against a real Obsidian install:
- **Obsidian:** 1.15.1 (arm64 AppImage) on Ubuntu in WSL, under WSLg.
- **Repository:** a disposable local clone of this repository, with its `origin` set to its
  GitHub URL. Nothing contacted GitHub.
- **How:**
  - A temporary test harness, not the VS Code command UI, called the same functions the
    commands use: plan and apply, connect, index, the source functions, search and the
    URI builder.
  - The person's own actions (create, append, rename) went through the Obsidian CLI.
  - Step 9 passed the URI, after VS Code's opener re-encoding, to the running app, then
    asked the CLI which note was active.
  - Step 10 is a VS Code state change and was not part of the harness.

Observed:

| Step | Result |
| --- | --- |
| 1 | Three notes created and read back exactly as previewed. |
| 2 | Three notes indexed, no diagnostics; both sources `locally_matched`. |
| 3, 4 | The person's note indexed. Its ADR was `locally_matched`, its issue and run `unverified`. The ADR resolved to the clone's file, the issue to `https://github.com/saulpatinojr/proj-code_conductor/issues/141`, and the run to its identifier. `decided_by` was `locally_matched`; the link to the missing id was `broken`. |
| 5 | The ADR, the issue and the run each found exactly that note. |
| 6 | The annotation changed the note's digest and stayed in the file, and search found it. |
| 7 | The ADR source and the `decided_by` link both became `stale`. |
| 8 | The old selection was refused with "The note changed, moved or is no longer in scope"; the note was found at `Knowledge layer choice.md` with the same id. |
| 9 | `obsidian://open?path=…/Knowledge%20layer%20choice.md` made that note the active file in Obsidian, which stayed running. |

The VS Code pickers, dialogs and settings were covered by the mocked VS Code tests, not by
this run. A walkthrough in an installed VSIX is still outstanding.
