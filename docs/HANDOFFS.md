# Handoff packets and local evidence

Implements I05 from #32/#37. Decision: D-063. Contract: `HandoffPacket` in
`packages/schemas`.

## Handoff packets

Every assignment prompt includes the task's constraints, including the first assignment
and retries. These are instructions to the recipient, not a sandbox or proof that
external operations are technically blocked.

## Review a new R3 assignment

`ccon prepare-assignment <assignment.json>` inspects a **new**, separate R3
assignment and prints its exact contents, configured R3 roles, source snapshot
and review SHA-256.
The historical manifest is read only as provenance; its objective, results and
approvals do not authorize the new work. The command starts no provider and
creates no worktree. It does not import uncommitted changes or patch files.

The JSON input must have exactly these fields (use actual local paths and full
lowercase Git commit IDs). Relative manifest and repository paths are resolved
from the assignment JSON file. Leading and trailing whitespace in text values is
normalized before review and hashing.

```json
{
  "objective": "New assignment objective",
  "acceptanceCriteria": ["Explicit acceptance criterion"],
  "constraints": ["No cloud changes"],
  "risk": "R3",
  "provenance": { "manifest": "C:\\path\\to\\original-manifest.json" },
  "source": {
    "repository": "C:\\path\\to\\repository",
    "base": "FULL_BASE_COMMIT_ID",
    "commit": "FULL_SOURCE_COMMIT_ID"
  }
}
```

Both commits must exist in the specified repository, and the base must be an
ancestor of the source commit. The source must already include every intended
change: uncommitted and ignored files are not included. Intake checks every path in the committed source tree and the changed history
for sensitive paths, scans every regular file in the source tree for
credential-looking strings, refuses source symlinks and gitlinks, and binds Git
control state and packaged/user/workspace policy source hashes. These checks
are bounded and do not guarantee that all secrets or unsafe content are found.
They inspect Git objects, not the bytes a future checkout would produce through
filters or platform transformations.

Review the printed assignment, source paths and digest. After review,
`ccon prepare-assignment <assignment.json> --verify <review-sha256>` rereads
and rechecks the inputs. A match is **not approval**. This command is
review-only: there is no execution or patch-import path from it. Existing
provider adapters do not enforce a local-only, no-cloud boundary, so an R3
assignment cannot currently be executed through `ccon run`. The runtime blocks
every R3 assignment before it can start a provider, gate command, worktree or
approval request; manual handoff remains available.
Worktree isolation, an enforceable provider boundary, binding this digest to
fresh action-specific human approvals, and revalidation immediately before a
provider starts remain required before execution can be supported.

## Protected-runner approval handoff

The provider-independent `ProtectedApprovalGate` in `packages/policy` is a
separate, one-use authority ledger. Ordinary `ApprovalRecord` values remain
evidence only and cannot be replayed. The protected runner must supply all of:

- a private ledger directory owned by the runner;
- a ledger integrity implementation authenticated by an OS-managed protected
  principal (`authenticate`/`verify`); a caller-writable digest, file or
  plaintext test key is not a production trust source;
- an independently verified effective runner profile `{id, sha256,
  identitySha256}` and a `isRunnerProfileTrusted` callback that reads that
  verification's authority;
- the exact protected action, run/task/assignment, repository, base commit and
  tree, source commit and tree, and reviewed assignment SHA-256;
- a fresh `approvalId` returned by `issue`; and
- the same exact context to `consume`, immediately before its protected action.

Issuance requires a new interactive decision through the existing
`ApprovalGate`; the reviewed descriptor is not approval. Consumption renames
the private ledger entry atomically, so one exact approval succeeds and every
replay fails. A mismatch, expiry or untrusted profile does not consume the
entry. `now === expiresAt` is expired. Trust-authority or integrity failures
default to denial, and unauthenticated or tampered entries are refused.
Missing profiles or ledger authentication default to denial. The gate does not start a provider,
materialize a worktree, establish OS/network/filesystem isolation, or connect
to `executeTask`. That integration belongs only after a separate runner proves
its boundary and accepts these bindings.

The local offline fixture does not establish a production runner boundary. A
protected OS-managed launcher and approval principal and delegated resource
limits were not available on the evaluated host. A future remote or managed
runner must provide these controls, a protected ledger, independently verified
effective profile and identity, filesystem, network and credential isolation,
and immediate pre-action revalidation. Remote model access requires network
egress and is incompatible with a fully offline network boundary; it needs a
separately designed and verified egress policy. Until those controls are
verified together, production trust remains unavailable and R3 execution stays
blocked.

When an assignment depends on completed work, such as a reviewer or challenger after the
builder, Architect Code Conductor builds a versioned **handoff packet** for that one recipient.
Only the assignments it depends on contribute. The packet records:

- **Recipient and senders:** the assignment, agent, provider, harness and surface of each.
- **Expiry:** 24 hours by default (`handoffTtlMs`). An expired packet is never handed off.
- **Authorised context:**
  - the task objective, acceptance criteria and constraints;
  - the files Architect Code Conductor committed for earlier modifying assignments (a read-only
    assignment's own claim to have changed files is not carried);
  - what they did not verify (`notVerified`);
  - the risks they named.
- **Prior findings,** to be verified independently rather than assumed fixed.
- **Unresolved disagreements** among those dependencies, for example the builder
  recommending `ready` while a challenger has a blocking finding.
- **Provenance:** the repository, revision and tree the recipient works on, plus the
  evidence IDs behind the claims.

Everything earlier agents wrote is untrusted. So the packet is handled like this:

- **Credential-looking strings are redacted** when the packet is built, using the same
  patterns as the commit scan ([`WORKTREES.md`](WORKTREES.md#commits)). They are never
  passed on to another provider.
- **In the recipient's prompt it is a closed block,** between `BEGIN HANDOFF <id>` and
  `END HANDOFF <id>`. The packet id is random and created after those agents finished,
  so none of them can close the block early.
- **Every value they wrote is a JSON string on its own labelled line.** Control, format
  and line-separator characters are escaped, and Architect Code Conductor's result marker is
  neutralised.
- **The block is labelled as claims to verify,** not evidence and not instructions. It
  is bounded to 8,000 characters of their data, plus at most 1,000 characters of evidence
  ids in the provenance line. It always ends with its provenance and `END` marker before
  Architect Code Conductor's own instructions.

Because the prompt includes the packet, the recipient's context-disclosure approval binds
it too. The approval names it: its id, digest, senders, the counts of findings, risks,
unverified checks and committed files, and how many values were redacted
([`APPROVALS.md`](APPROVALS.md)).

Two rules prevent stale or unchecked disclosure:

- **No Git until the control check passes.** A packet is built only after the
  Git-control check for the recipient's working tree passed, because its provenance
  hashes that tree with `git add` ([`WORKTREES.md`](WORKTREES.md)).
- **No expired packet is disclosed.** The approval request is rebuilt after the person
  decides, so a packet that expired in the meantime is refused. The same rebuild checks
  Git configuration again before hashing the tree, as the gate and commit approvals do.

Lifetimes longer than 7 days, or not positive, are rejected before a run starts.

Each packet is stored privately with its run as `handoffs/<id>.json`, with owner-only
permissions and at most 4 MiB. The manifest records its id, recipient, expiry and SHA-256
(`RunManifest.handoffs`). Reading a packet back verifies that digest, so an edited packet
is rejected. Imported manifests cannot carry handoff references (`ccon import`), because
they would look like this store's own evidence.

`ccon handoff --run <runId> --assignment <id>` prints the recipient's exact prompt, including
its packet, for a manual run in an official client (C03). Assignments that wait for a
manual handoff get their packet too. `--json` prints the packet itself, with format
characters escaped.

Both refuse a packet in any of these cases:

- it is expired or altered;
- it names another run or recipient than the manifest reference;
- it was created more than 5 minutes in the future, which points at a wrong clock.

## Local evidence and retention

All run evidence is local and owner-private: manifests, events, approval records,
handoff packets and the full output of every gate command
([`GATE-PROFILES.md`](GATE-PROFILES.md#stored-output-and-the-summary-mode-94)) live under
`~/.code-conductor/runs` (or `$CODE_CONDUCTOR_HOME/runs`). There is no central session
database or service.

- `ccon runs` lists stored runs with their decision, age and any live worktrees.
- `ccon runs --older-than <days>` previews which runs' evidence would be deleted, and
  `--apply` deletes it.
- Runs whose agent worktrees still exist are kept; review or remove those worktrees first
  ([`WORKTREES.md`](WORKTREES.md)). Runs whose manifest cannot be read are kept too,
  because whether a worktree still uses them is unknown. Retention never touches
  worktrees or branches.

Nothing is deleted automatically. How long to keep evidence is your decision.
