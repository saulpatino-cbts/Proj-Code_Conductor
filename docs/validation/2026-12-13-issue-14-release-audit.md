# Audit of #14 against its acceptance criteria, 2026-12-13

**Issue:** [#14](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/14), "Release engineering: Marketplace, VSIX, CLI, provenance, SBOM, customer trust".
**Method:** a read-only check of the latest release, its workflow run, its assets and the repository's environments, plus the release documentation. Nothing was published, rerun, retagged or deleted.

## Acceptance criteria

| Criterion | Evidence (2026-12-13) | Result |
|---|---|---|
| One workflow produces tested release-candidate artifacts from a tagged commit | The Release workflow ran for tag `v0.2.0` ([run 48488772378](https://github.com/saulpatinojr/Proj-Code_Conductor/actions/runs/48488772378), 2026-12-10). Its jobs **Release candidate**, **Attest build provenance**, **Draft GitHub release** and **Publish to the Marketplace** all succeeded. `docs/RELEASE.md` lists the checks the candidate job runs before packaging. | Met |
| Release artifacts can be verified against commit and build provenance | The [v0.2.0 release](https://github.com/saulpatinojr/Proj-Code_Conductor/releases/tag/v0.2.0) carries `code-conductor-0.2.0.vsix`, the CycloneDX SBOM `code-conductor-0.2.0.cdx.json` and `SHA256SUMS`. `sha256sum -c SHA256SUMS`: both OK. The strict command from `docs/RELEASE.md` exited 0: `gh attestation verify` with `--cert-identity …/release.yml@refs/tags/v0.2.0`, `--source-ref refs/tags/v0.2.0`, `--source-digest 31e367b3…` and `--deny-self-hosted-runners`. The tag's commit `31e367b` is an ancestor of `main`. | Met |
| Clean-machine install through the Marketplace or a VSIX | `code --install-extension hybridcloudworks.code-conductor-vscode` installed 0.2.0 from the Marketplace into a clean profile on Linux. The 12-check installed-extension smoke then passed ([record](2026-12-10-marketplace-vsix-smoke.md)). The packaged VSIX was also click-tested on Windows 11 ARM64 and Linux arm64 ([record](2026-12-12-windows-vsix-clickthrough.md)). | Met (Linux clean profile from the Marketplace; a clean Windows machine from the Marketplace was not tried) |
| Rollback, deprecation and update policy documented | `docs/RELEASE.md`, sections "Versions" and "Roll back, deprecate, remove". | Met |
| Publication credentials use least privilege and are protected by environments and approval | The `marketplace` environment has a required reviewer and a custom branch and tag policy (read through the environments API). Publishing signs in with a workflow identity federated to Entra ID, with no stored personal access token ([Marketplace publishing](../MARKETPLACE-PUBLISHING.md)). Secret values and names were not read. | Met (configuration read; secret contents not inspected) |

## Requirements from the issue body that are not met

These were listed under the objective and the trust requirements, not as acceptance criteria. They moved to follow-ups:

- A Marketplace pre-release channel (`docs/RELEASE.md` says pre-release packages are not built yet) and the optional standalone `ccon` CLI channel: [#267](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/267).
- A privacy and telemetry disclosure (none found in `README.md`, `SECURITY.md` or the extension README), and documentation of the Marketplace's own signature check: [#268](https://github.com/saulpatinojr/Proj-Code_Conductor/issues/268).

## Correction

`docs/STATUS.md` still said "Clean-machine installation from the Marketplace is still unverified". The Linux clean-profile Marketplace install of 2026-12-10 verified it for Linux, and the line now says so.
