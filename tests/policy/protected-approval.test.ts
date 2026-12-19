import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProtectedApprovalGate, type ProtectedLedgerIntegrity, type ProtectedRunApprovalContext } from '../../packages/policy/src/index.js';
import type { Approver } from '../../packages/policy/src/approvals.js';

const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });

const approve: Approver = { decide: async () => ({ approved: true, approver: 'test' }) };
const ledgerIntegrity: ProtectedLedgerIntegrity = {
  authenticate: (payload) => createHmac('sha256', 'inert-test-principal').update(payload).digest('hex'),
  verify: (payload, authentication) => {
    const expected = Buffer.from(createHmac('sha256', 'inert-test-principal').update(payload).digest('hex'));
    const supplied = Buffer.from(authentication);
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  },
};
const context = (): ProtectedRunApprovalContext => ({
  action: 'start-offline-protected-run',
  runId: 'RUN-1',
  taskId: 'TASK-1',
  assignmentId: 'A-1',
  repository: '/work/repository',
  base: 'a'.repeat(40),
  baseTree: 'b'.repeat(40),
  source: 'c'.repeat(40),
  sourceTree: 'd'.repeat(40),
  reviewedAssignmentSha256: 'e'.repeat(64),
  runnerProfile: { id: 'offline-linux-profile', sha256: 'f'.repeat(64), identitySha256: '1'.repeat(64) },
});

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'cc-protected-approval-'));
  temporary.push(root);
  return root;
}

describe('protected one-use approval ledger', () => {
  it('binds action, exact reviewed snapshot and runner profile to an approval id and consumes once', async () => {
    const gate = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, isRunnerProfileTrusted: () => true, ledgerIntegrity });
    const original = context();
    const issued = await gate.issue(original);
    expect(issued.approved).toBe(true);
    expect(issued.approvalId).toMatch(/^[a-f0-9-]{36}$/);
    expect(gate.consume(issued.approvalId!, original).record.requestDigest).toBe(issued.record?.requestDigest);
    expect(() => gate.consume(issued.approvalId!, original)).toThrow(/already been consumed/);
  });

  it.each([
    ['action', (value: ProtectedRunApprovalContext) => { value.action = 'another-action'; }],
    ['review descriptor', (value: ProtectedRunApprovalContext) => { value.reviewedAssignmentSha256 = '2'.repeat(64); }],
    ['source', (value: ProtectedRunApprovalContext) => { value.source = '3'.repeat(40); }],
    ['source tree', (value: ProtectedRunApprovalContext) => { value.sourceTree = '4'.repeat(40); }],
    ['profile', (value: ProtectedRunApprovalContext) => { value.runnerProfile.sha256 = '5'.repeat(64); }],
    ['runner identity', (value: ProtectedRunApprovalContext) => { value.runnerProfile.identitySha256 = '6'.repeat(64); }],
  ])('refuses a mismatched %s without consuming the valid approval', async (_name, change) => {
    const gate = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, isRunnerProfileTrusted: () => true, ledgerIntegrity });
    const original = context();
    const issued = await gate.issue(original);
    const mismatch = structuredClone(original);
    change(mismatch);
    expect(() => gate.consume(issued.approvalId!, mismatch)).toThrow(/does not match the exact action/);
    expect(() => gate.consume(issued.approvalId!, original)).not.toThrow();
  });

  it('allows exactly one winner under concurrent consumption', async () => {
    const gate = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, isRunnerProfileTrusted: () => true, ledgerIntegrity });
    const original = context();
    const issued = await gate.issue(original);
    const attempts = await Promise.allSettled(Array.from({ length: 20 }, () => Promise.resolve().then(() => gate.consume(issued.approvalId!, original))));
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(19);
  });

  it('defaults to denial without an independently trusted effective runner profile', async () => {
    const original = context();
    const missing = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, ledgerIntegrity });
    expect(await missing.issue(original)).toMatchObject({ approved: false });
    let trusted = false;
    const gated = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, isRunnerProfileTrusted: () => trusted, ledgerIntegrity });
    const untrusted = await gated.issue(original);
    expect(untrusted.approved).toBe(false);
    expect(untrusted.approvalId).toBeUndefined();
    trusted = true;
    const issued = await gated.issue(original);
    trusted = false;
    expect(() => gated.consume(issued.approvalId!, original)).toThrow(/not trusted/);
    trusted = true;
    expect(() => gated.consume(issued.approvalId!, original)).not.toThrow();
  });

  it('does not issue from an existing approval record or reuse an expired grant', async () => {
    let clock = 1_000_000;
    const gate = new ProtectedApprovalGate({ ledgerRoot: scratch(), approver: approve, ttlMs: 1000, now: () => clock, isRunnerProfileTrusted: () => true, ledgerIntegrity });
    const original = context();
    const issued = await gate.issue(original);
    clock += 1000;
    expect(() => gate.consume(issued.approvalId!, original)).toThrow(/expired/);
    expect(() => gate.consume(issued.approvalId!, original)).toThrow(/expired/);
  });

  it('rejects an unauthenticated or tampered ledger entry', async () => {
    const root = scratch();
    const gate = new ProtectedApprovalGate({ ledgerRoot: root, approver: approve, isRunnerProfileTrusted: () => true, ledgerIntegrity });
    const original = context();
    const issued = await gate.issue(original);
    const path = join(root, `${issued.approvalId}.json`);
    const tampered = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    (tampered.record as Record<string, unknown>).summary = 'tampered';
    writeFileSync(path, JSON.stringify(tampered));
    expect(() => gate.consume(issued.approvalId!, original)).toThrow(/authentication/);
  });

  it('fails closed when profile trust or ledger authentication errors', async () => {
    const root = scratch();
    const throwingTrust = new ProtectedApprovalGate({ ledgerRoot: root, approver: approve, isRunnerProfileTrusted: () => { throw new Error('trust store unavailable'); }, ledgerIntegrity });
    expect(await throwingTrust.issue(context())).toMatchObject({ approved: false });
    const throwingIntegrity: ProtectedLedgerIntegrity = { authenticate: () => { throw new Error('key unavailable'); }, verify: () => false };
    const sealed = new ProtectedApprovalGate({ ledgerRoot: root, approver: approve, isRunnerProfileTrusted: () => true, ledgerIntegrity: throwingIntegrity });
    const unauthenticated = await sealed.issue(context());
    expect(unauthenticated.approved).toBe(false);
    expect(unauthenticated.approvalId).toBeUndefined();
  });
});
