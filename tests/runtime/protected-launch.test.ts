import { createHmac, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProtectedApprovalGate, type ProtectedLedgerIntegrity } from '../../packages/policy/src/index.js';
import type { Approver } from '../../packages/policy/src/approvals.js';
import {
  launchApprovalContext, launchProtectedRun, PROTECTED_OPERATIONS, runnerProfileFor, stageCommittedSnapshot,
  stagedSnapshotProblems, unavailableIsolatedBackend, type BackendQualification, type GuestLaunchOutcome, type GuestLaunchRequest, type IsolatedBackend,
  type ProtectedLaunchBinding, type ProtectedLaunchCurrentState,
} from '../../packages/runtime/src/protected-launch.js';

// Every backend here is a MOCKED test double. These tests prove the binding, recheck,
// one-use consumption and fail-closed ordering only; they are not evidence of host isolation.

const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0)) {
    try { rmSync(path, { recursive: true, force: true }); } catch { /* staged files are read-only on some hosts */ }
  }
});

function scratch(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(root);
  return root;
}

const approve: Approver = { decide: async () => ({ approved: true, approver: 'test-principal' }) };
const deny: Approver = { decide: async () => ({ approved: false, approver: 'test-principal' }) };
const ledgerIntegrity: ProtectedLedgerIntegrity = {
  authenticate: (payload) => createHmac('sha256', 'inert-test-principal').update(payload).digest('hex'),
  verify: (payload, authentication) => {
    const expected = Buffer.from(createHmac('sha256', 'inert-test-principal').update(payload).digest('hex'));
    const supplied = Buffer.from(authentication);
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  },
};
const IMAGE = 'a'.repeat(64);
const TOOLCHAIN = 'b'.repeat(64);
const POLICY = 'c'.repeat(64);
const REVIEW = 'd'.repeat(64);
const qualification = (overrides: Partial<BackendQualification> = {}): BackendQualification => ({
  backendId: 'mock-offline-vm', evidence: 'observed', identitySha256: '1'.repeat(64), imageSha256: IMAGE, toolchainSha256: TOOLCHAIN,
  controls: { noGuestNetwork: true, noSharedMounts: true, noCredentials: true, noHostControlInterfaces: true, disposableGuest: true, boundedRuntime: true, boundedOutput: true, descendantTermination: true },
  findings: ['mocked test double'], ...overrides,
});

function repository() {
  const root = scratch('cc-launch-repo-');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.safecrlf=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  // A checkout would convert LF to CRLF; the staged snapshot must keep the committed bytes.
  writeFileSync(join(root, '.gitattributes'), '*.txt text eol=crlf\n');
  writeFileSync(join(root, 'readme.txt'), 'base\n');
  git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'readme.txt'), 'reviewed line one\nline two\n');
  git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'source');
  const source = git('rev-parse', 'HEAD');
  return { root, git, base, baseTree: git('rev-parse', `${base}^{tree}`), source, sourceTree: git('rev-parse', `${source}^{tree}`) };
}

interface Harness {
  binding: ProtectedLaunchBinding;
  snapshotRoot: string;
  gate: ProtectedApprovalGate;
  backend: IsolatedBackend & { launches: number; requests: GuestLaunchRequest[] };
  current: ProtectedLaunchCurrentState;
  approvalId: string;
  ledger: string;
}

async function harness(options: { outcome?: (request: GuestLaunchRequest) => Promise<GuestLaunchOutcome>; qualify?: () => BackendQualification; trusted?: () => boolean; approver?: Approver; ttlMs?: number; now?: () => number } = {}): Promise<Harness> {
  const repo = repository();
  const snapshot = stageCommittedSnapshot(repo.root, repo.source, repo.sourceTree, scratch('cc-launch-stage-'));
  const profile = runnerProfileFor(qualification());
  const binding: ProtectedLaunchBinding = {
    version: 1, runId: 'RUN-1', taskId: 'TASK-1', assignmentId: 'A-1', repository: repo.root,
    base: repo.base, baseTree: repo.baseTree, source: repo.source, sourceTree: repo.sourceTree,
    reviewedAssignmentSha256: REVIEW, snapshotSha256: snapshot.sha256,
    operation: { id: 'synthetic-canary', argv: [...PROTECTED_OPERATIONS['synthetic-canary']!] },
    policySha256: POLICY, imageSha256: IMAGE, toolchainSha256: TOOLCHAIN, runnerProfile: profile,
    limits: { timeoutMs: 2000, maxOutputBytes: 4096 },
  };
  const ledger = scratch('cc-launch-ledger-');
  const gate = new ProtectedApprovalGate({
    ledgerRoot: ledger, approver: options.approver ?? approve, ledgerIntegrity,
    isRunnerProfileTrusted: options.trusted ?? ((candidate) => candidate.sha256 === profile.sha256 && candidate.id === profile.id),
    ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}), ...(options.now ? { now: options.now } : {}),
  });
  const issued = await gate.issue(launchApprovalContext(binding));
  const backend = {
    id: 'mock-offline-vm', launches: 0, requests: [] as GuestLaunchRequest[],
    qualify: options.qualify ?? (() => qualification()),
    async launch(request: GuestLaunchRequest): Promise<GuestLaunchOutcome> {
      backend.launches += 1;
      backend.requests.push(request);
      return options.outcome ? options.outcome(request) : { exitCode: 0, output: 'inert synthetic canary ok', descendantsStopped: true, guestDisposed: true, importedSnapshotSha256: request.snapshot.sha256 };
    },
  };
  return {
    binding, snapshotRoot: snapshot.root, gate, backend, ledger, approvalId: issued.approvalId ?? '',
    current: { reviewedAssignmentSha256: REVIEW, policySha256: POLICY, baseTree: repo.baseTree, sourceTree: repo.sourceTree },
  };
}

const run = (h: Harness, recheck: () => ProtectedLaunchCurrentState = () => h.current) =>
  launchProtectedRun({ gate: h.gate, backend: h.backend, approvalId: h.approvalId, binding: h.binding, snapshotRoot: h.snapshotRoot, recheck });

describe('exact committed snapshot staging', () => {
  it('stages raw committed bytes rather than a filtered checkout and detects every kind of drift', () => {
    const repo = repository();
    const snapshot = stageCommittedSnapshot(repo.root, repo.source, repo.sourceTree, scratch('cc-launch-stage-'));
    expect(readFileSync(join(snapshot.root, 'readme.txt'), 'utf8')).toBe('reviewed line one\nline two\n');
    expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual([]);
    expect(() => stageCommittedSnapshot(repo.root, repo.source, repo.baseTree, scratch('cc-launch-stage-'))).toThrow(/reviewed tree/);

    const file = join(snapshot.root, 'readme.txt');
    chmodSync(file, 0o600);
    writeFileSync(file, 'reviewed line one\r\nline two\r\n');
    expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual(['altered readme.txt']);
    writeFileSync(file, 'reviewed line one\nline two\n');
    writeFileSync(join(snapshot.root, 'extra.txt'), 'x');
    expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual(['unexpected extra.txt']);
    unlinkSync(join(snapshot.root, 'extra.txt'));
    unlinkSync(file);
    expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual(['missing readme.txt']);
    writeFileSync(file, 'reviewed line one\nline two\n');
    mkdirSync(join(snapshot.root, 'empty'));
    expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual(['unexpected directory empty']);
    rmdirSync(join(snapshot.root, 'empty'));
    if (process.platform !== 'win32') {
      chmodSync(file, 0o755);
      expect(stagedSnapshotProblems(repo.root, repo.source, snapshot.root, snapshot.sha256)).toEqual(['mode changed readme.txt']);
    }
  });
});

describe('protected R3 launch (mocked backend)', () => {
  it('launches once with fixed arguments, consumes the grant and treats redacted output as untrusted', async () => {
    const canary = `ghp_${'Z'.repeat(36)}`;
    const h = await harness({ outcome: async (request) => ({ exitCode: 0, output: `inert ${canary}`, descendantsStopped: true, guestDisposed: true, importedSnapshotSha256: request.snapshot.sha256 }) });
    const result = await run(h);
    expect(result).toMatchObject({ status: 'completed', launched: true, grantConsumed: true });
    expect(h.backend.launches).toBe(1);
    expect(result.audit.output).toMatchObject({ untrusted: true, redactions: 1, truncated: false });
    expect(JSON.stringify(result)).not.toContain(canary);
    const replay = await run(h);
    expect(replay).toMatchObject({ status: 'blocked', launched: false, grantConsumed: false });
    expect(replay.blocker).toMatch(/already been consumed|not present/);
    expect(h.backend.launches).toBe(1);
  });

  it('hands the guest sealed bytes from the final recheck, so later staging-path edits cannot reach it', async () => {
    const h = await harness({
      outcome: async (request) => {
        const file = join(h.snapshotRoot, 'readme.txt');
        chmodSync(file, 0o600);
        writeFileSync(file, 'swapped after the check\n');
        return { exitCode: 0, output: '', descendantsStopped: true, guestDisposed: true, importedSnapshotSha256: request.snapshot.sha256 };
      },
    });
    expect((await run(h)).status).toBe('completed');
    const [request] = h.backend.requests;
    expect(request!.snapshot.sha256).toBe(h.binding.snapshotSha256);
    expect(request!.snapshot.files.map((item) => [item.path, item.mode, item.bytes.toString('utf8')])).toEqual([
      ['.gitattributes', '100644', '*.txt text eol=crlf\n'], ['readme.txt', '100644', 'reviewed line one\nline two\n'],
    ]);
    expect(Object.isFrozen(request!.snapshot.files)).toBe(true);
    expect(request).not.toHaveProperty('snapshotRoot');
  });

  it('treats a guest that does not confirm the approved snapshot import as ambiguous', async () => {
    const h = await harness({ outcome: async () => ({ exitCode: 0, output: '', descendantsStopped: true, guestDisposed: true, importedSnapshotSha256: '0'.repeat(64) }) });
    const result = await run(h);
    expect(result).toMatchObject({ status: 'ambiguous', grantConsumed: true });
    expect(result.blocker).toMatch(/approved snapshot/);
  });

  it('requalifies the backend after consumption and refuses a changed launcher identity', async () => {
    let calls = 0;
    const changed = await harness({ qualify: () => (++calls === 1 ? qualification() : qualification({ controls: { ...qualification().controls, noSharedMounts: false } })) });
    const result = await run(changed);
    expect(result).toMatchObject({ status: 'blocked', launched: false, grantConsumed: true });
    expect(result.blocker).toMatch(/changed after the grant was consumed: noSharedMounts/);
    expect(changed.backend.launches).toBe(0);
    const identity = await harness({ qualify: () => qualification({ identitySha256: '7'.repeat(64) }) });
    expect((await run(identity)).blocker).toMatch(/launcher identity differs/);
    expect(identity.backend.launches).toBe(0);
  });

  it('allows exactly one concurrent launch per grant; every replay starts nothing', async () => {
    const h = await harness();
    const results = await Promise.all(Array.from({ length: 8 }, () => run(h)));
    expect(results.filter((item) => item.status === 'completed')).toHaveLength(1);
    expect(results.filter((item) => item.status === 'blocked' && !item.launched)).toHaveLength(7);
    expect(h.backend.launches).toBe(1);
  });

  it('blocks exact materialization drift before consuming the grant', async () => {
    const h = await harness();
    const file = join(h.snapshotRoot, 'readme.txt');
    chmodSync(file, 0o600);
    writeFileSync(file, 'tampered\n');
    const result = await run(h);
    expect(result).toMatchObject({ status: 'blocked', launched: false, grantConsumed: false });
    expect(result.blocker).toMatch(/altered readme\.txt/);
    expect(h.backend.launches).toBe(0);
    expect(() => h.gate.consume(h.approvalId, launchApprovalContext(h.binding))).not.toThrow();
  });

  it('spends the grant but launches nothing when inputs drift after consumption', async () => {
    const h = await harness();
    let calls = 0;
    const result = await run(h, () => (++calls === 1 ? h.current : { ...h.current, policySha256: 'e'.repeat(64) }));
    expect(result).toMatchObject({ status: 'blocked', launched: false, grantConsumed: true });
    expect(result.blocker).toMatch(/after the grant was consumed: policy changed.*fresh protected grant/);
    expect(h.backend.launches).toBe(0);
    expect((await run(h)).blocker).toMatch(/already been consumed|not present/);
  });

  it.each([
    ['reviewed assignment', (s: ProtectedLaunchCurrentState) => ({ ...s, reviewedAssignmentSha256: 'f'.repeat(64) }), /reviewed assignment changed/],
    ['policy', (s: ProtectedLaunchCurrentState) => ({ ...s, policySha256: 'f'.repeat(64) }), /policy changed/],
    ['source tree', (s: ProtectedLaunchCurrentState) => ({ ...s, sourceTree: 'f'.repeat(40) }), /source tree changed/],
    ['recheck error', () => { throw new Error('policy store unavailable'); }, /could not be rechecked/],
  ])('blocks %s drift or errors without consuming', async (_name, change, pattern) => {
    const h = await harness();
    const result = await run(h, () => change(h.current));
    expect(result).toMatchObject({ status: 'blocked', grantConsumed: false });
    expect(result.blocker).toMatch(pattern);
    expect(h.backend.launches).toBe(0);
  });

  it('refuses missing, forged, expired and denied grants and trust-authority errors', async () => {
    const missing = await harness();
    missing.approvalId = '00000000-0000-4000-8000-000000000000';
    expect((await run(missing)).blocker).toMatch(/not present/);

    const forged = await harness();
    const path = join(forged.ledger, `${forged.approvalId}.json`);
    const entry = JSON.parse(readFileSync(path, 'utf8')) as { record: { summary: string } };
    entry.record.summary = 'forged';
    writeFileSync(path, JSON.stringify(entry));
    expect((await run(forged)).blocker).toMatch(/authentication/);

    let clock = 1_000_000;
    const expired = await harness({ ttlMs: 1000, now: () => clock });
    clock += 1000;
    expect((await run(expired)).blocker).toMatch(/expired/);

    const denied = await harness({ approver: deny });
    expect(denied.approvalId).toBe('');
    expect((await run(denied)).status).toBe('blocked');

    let trust = true;
    const revoked = await harness({ trusted: () => { if (!trust) throw new Error('trust store down'); return true; } });
    trust = false;
    expect((await run(revoked)).blocker).toMatch(/not trusted/);
    for (const h of [missing, forged, expired, denied, revoked]) expect(h.backend.launches).toBe(0);
  });

  it('refuses unqualified, mocked, unavailable or substituted backends and non-fixed operations', async () => {
    const mocked = await harness({ qualify: () => qualification({ evidence: 'mocked' }) });
    expect((await run(mocked)).blocker).toMatch(/not observed host evidence/);
    const network = await harness({ qualify: () => qualification({ controls: { ...qualification().controls, noGuestNetwork: false } }) });
    expect((await run(network)).blocker).toMatch(/noGuestNetwork was not observed/);
    const image = await harness({ qualify: () => qualification({ imageSha256: '9'.repeat(64) }) });
    expect((await run(image)).blocker).toMatch(/differs from the approved runner profile/);
    const unavailable = await harness();
    const result = await launchProtectedRun({ gate: unavailable.gate, backend: unavailableIsolatedBackend('mock-offline-vm', ['no backend']), approvalId: unavailable.approvalId, binding: unavailable.binding, snapshotRoot: unavailable.snapshotRoot, recheck: () => unavailable.current });
    expect(result.blocker).toMatch(/evidence is unavailable/);
    const operation = await harness();
    operation.binding.operation.argv.push('--network');
    expect((await run(operation)).blocker).toMatch(/fixed operation/);
    for (const h of [mocked, network, image, unavailable, operation]) {
      expect(h.backend.launches).toBe(0);
      expect(() => h.gate.consume(h.approvalId, launchApprovalContext({ ...h.binding, operation: { id: 'synthetic-canary', argv: [...PROTECTED_OPERATIONS['synthetic-canary']!] } }))).not.toThrow();
    }
  });

  it('treats backend errors, timeouts and unconfirmed disposal as ambiguous and never retries', async () => {
    const thrown = await harness({ outcome: () => Promise.reject(new Error('guest crashed')) });
    expect(await run(thrown)).toMatchObject({ status: 'ambiguous', grantConsumed: true });
    const hung = await harness({ outcome: () => new Promise<GuestLaunchOutcome>(() => undefined) });
    hung.binding.limits.timeoutMs = 20;
    const timedOut = await launchProtectedRun({ gate: hung.gate, backend: hung.backend, approvalId: (await hung.gate.issue(launchApprovalContext(hung.binding))).approvalId!, binding: hung.binding, snapshotRoot: hung.snapshotRoot, recheck: () => hung.current });
    expect(timedOut).toMatchObject({ status: 'ambiguous' });
    expect(timedOut.blocker).toMatch(/runtime limit/);
    const kept = await harness({ outcome: async (request) => ({ exitCode: 0, output: '', descendantsStopped: true, guestDisposed: false, importedSnapshotSha256: request.snapshot.sha256 }) });
    expect(await run(kept)).toMatchObject({ status: 'ambiguous' });
    const noisy = await harness({ outcome: async (request) => ({ exitCode: 0, output: 'x'.repeat(5000), descendantsStopped: true, guestDisposed: true, importedSnapshotSha256: request.snapshot.sha256 }) });
    const truncated = await run(noisy);
    expect(truncated).toMatchObject({ status: 'failed', audit: { output: { truncated: true, bytes: 5000 } } });
    expect(truncated.audit.output!.text).toHaveLength(4096);
    for (const h of [thrown, kept, noisy]) {
      expect((await run(h)).status).toBe('blocked');
      expect(h.backend.launches).toBe(1);
    }
  });
});
