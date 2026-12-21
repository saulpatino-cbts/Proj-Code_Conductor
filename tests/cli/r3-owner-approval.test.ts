import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalApprover } from '../../packages/cli/src/approval-prompt.js';
import {
  brokerR3OwnerApproval, ephemeralLedgerIntegrity, parseR3ApproveArgs, r3ApprovalContext, r3BindingSha256, r3RunnerProfile,
  R3_OPERATION, type R3OwnerApprovalInput,
} from '../../packages/cli/src/r3-owner-approval.js';
import { ProtectedApprovalGate, type ApprovalDecision, type Approver } from '../../packages/policy/src/index.js';
import type { ApprovalRequest } from '../../packages/schemas/src/index.js';

const harnessRoot = resolve('tests/r3-harness');
const profile = r3RunnerProfile(harnessRoot);
const input: R3OwnerApprovalInput = {
  requestId: '0b6f6c34-8f6e-4d6a-9a43-2b1d7c0e5f11', snapshotSha256: '1'.repeat(64), operation: R3_OPERATION,
  timeoutSeconds: 120, maxOutputBytes: 65536, runnerProfileSha256: profile.sha256,
};
const roots: string[] = [];
const ledger = (): string => { const root = mkdtempSync(join(tmpdir(), 'r3-owner-test-')); roots.push(root); return root; };
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** Test-only stand-in for the owner at the terminal. */
class SimulatedOwner implements Approver {
  readonly seen: ApprovalRequest[][] = [];
  constructor(private readonly answer: ApprovalDecision | undefined, private readonly during?: () => void) {}
  async decide(requests: readonly ApprovalRequest[]): Promise<ApprovalDecision | undefined> {
    this.seen.push([...requests]);
    this.during?.();
    return this.answer;
  }
}

describe('R3 owner approval broker', () => {
  it('approves once when the owner approves the exact displayed binding, and leaves no ledger file', async () => {
    const owner = new SimulatedOwner({ approved: true, approver: 'interactive-terminal' });
    const root = ledger();
    const result = await brokerR3OwnerApproval(input, { harnessRoot, approver: owner, ledgerRoot: root });
    expect(result).toMatchObject({ kind: 'r3-owner-approval', approved: true, consumed: true, requestId: input.requestId, approver: 'interactive-terminal' });
    expect(result.bindingSha256).toBe(r3BindingSha256(input));
    expect(Date.parse(result.expiresAt!)).toBeGreaterThan(Date.now());
    const bindings = owner.seen[0]![0]!.bindings;
    expect(bindings).toMatchObject({
      'launch.snapshotSha256': input.snapshotSha256, 'launch.operation': R3_OPERATION, 'launch.timeoutSeconds': '120',
      'launch.maxOutputBytes': '65536', 'launch.runnerProfileSha256': profile.sha256, launchBinding: result.bindingSha256,
    });
    expect(readdirSync(root).every((name) => name.endsWith('.consumed.json'))).toBe(true);
  });

  it('refuses a non-interactive process (no owner can be asked)', async () => {
    const io = new PassThrough() as PassThrough & { isTTY?: boolean };
    io.isTTY = false;
    const result = await brokerR3OwnerApproval(input, { harnessRoot, approver: new TerminalApprover(io, io), ledgerRoot: ledger() });
    expect(result).toMatchObject({ approved: false, consumed: false });
    expect(result.blocker).toMatch(/no interactive approver/);
  });

  it('refuses when the owner denies', async () => {
    const result = await brokerR3OwnerApproval(input, { harnessRoot, approver: new SimulatedOwner({ approved: false, approver: 'interactive-terminal' }), ledgerRoot: ledger() });
    expect(result).toMatchObject({ approved: false, consumed: false });
    expect(result.blocker).toMatch(/denied/);
  });

  it('refuses a mismatched runner profile without asking the owner', async () => {
    const owner = new SimulatedOwner({ approved: true, approver: 'interactive-terminal' });
    const result = await brokerR3OwnerApproval({ ...input, runnerProfileSha256: '2'.repeat(64) }, { harnessRoot, approver: owner });
    expect(result.approved).toBe(false);
    expect(owner.seen).toHaveLength(0);
  });

  it('refuses invalid bindings without asking the owner', async () => {
    const owner = new SimulatedOwner({ approved: true, approver: 'interactive-terminal' });
    for (const bad of [{ operation: 'other' }, { timeoutSeconds: 0 }, { maxOutputBytes: 2_000_000 }, { snapshotSha256: 'ABC' }, { requestId: 'not-a-uuid' }]) {
      expect((await brokerR3OwnerApproval({ ...input, ...bad }, { harnessRoot, approver: owner })).approved).toBe(false);
    }
    expect(owner.seen).toHaveLength(0);
  });

  it('refuses an approval given after it expired', async () => {
    let clock = Date.parse('2026-12-20T00:00:00Z');
    const owner = new SimulatedOwner({ approved: true, approver: 'interactive-terminal' }, () => { clock += 6 * 60 * 1000; });
    const result = await brokerR3OwnerApproval(input, { harnessRoot, approver: owner, now: () => clock, ttlMs: 5 * 60 * 1000, ledgerRoot: ledger() });
    expect(result).toMatchObject({ approved: false, consumed: false });
    expect(result.blocker).toMatch(/expired/);
  });

  it('never accepts a self-created grant file, a grant from another broker process, or a reused grant', async () => {
    const root = ledger();
    const context = r3ApprovalContext(input, profile, harnessRoot);
    const trusted = (): boolean => true;
    const owner = new SimulatedOwner({ approved: true, approver: 'interactive-terminal' });
    const other = new ProtectedApprovalGate({ ledgerRoot: root, approver: owner, isRunnerProfileTrusted: trusted, ledgerIntegrity: ephemeralLedgerIntegrity() });
    const issued = await other.issue(context);
    expect(issued.approved).toBe(true);
    const gate = new ProtectedApprovalGate({ ledgerRoot: root, approver: owner, isRunnerProfileTrusted: trusted, ledgerIntegrity: ephemeralLedgerIntegrity() });
    expect(() => gate.consume(issued.approvalId!, context)).toThrow(/authentication is invalid/);

    const forgedId = '7c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
    writeFileSync(join(root, `${forgedId}.json`), JSON.stringify({
      version: 1, approvalId: forgedId, requestDigest: 'a'.repeat(64), contextDigest: 'b'.repeat(64),
      record: { ...issued.record, status: 'approved' }, authentication: 'c'.repeat(64),
    }));
    expect(() => gate.consume(forgedId, context)).toThrow();

    const own = await gate.issue(context);
    expect(gate.consume(own.approvalId!, context).approvalId).toBe(own.approvalId);
    expect(() => gate.consume(own.approvalId!, context)).toThrow(/already been consumed/);
  });

  it('parses only the documented arguments', () => {
    expect(parseR3ApproveArgs(['--request-id', input.requestId, '--snapshot', input.snapshotSha256, '--operation', R3_OPERATION, '--timeout', '120', '--max-output', '65536', '--runner-profile', profile.sha256])).toEqual(input);
    expect(typeof parseR3ApproveArgs(['--request-id', input.requestId, '--request-id', input.requestId])).toBe('string');
    expect(typeof parseR3ApproveArgs(['--approval-file', 'x'])).toBe('string');
  });

  it('computes the binding digest the PowerShell harness computes', () => {
    expect(r3BindingSha256({ snapshotSha256: '1'.repeat(64), operation: R3_OPERATION, timeoutSeconds: 120, maxOutputBytes: 65536, runnerProfileSha256: '2'.repeat(64) }))
      .toBe('bf0605b9fbd34222e9095b35f4b7acc84443d6c85c346a26119ecab7477f0ad8');
  });
});
