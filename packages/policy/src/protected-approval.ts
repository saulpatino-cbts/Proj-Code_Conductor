import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ApprovalRecord, ApprovalRequest } from '@code-conductor/schemas';
import { ApprovalGate, approvalBlocker, approvalDigest, type Approver } from './approvals.js';

const MAX_LEDGER_BYTES = 32 * 1024;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GIT_OBJECT = /^[a-f0-9]{40,64}$/;

export interface ProtectedRunnerProfile {
  id: string;
  sha256: string;
  identitySha256: string;
}

export interface ProtectedRunApprovalContext {
  action: string;
  runId: string;
  taskId: string;
  assignmentId?: string;
  repository: string;
  base: string;
  baseTree: string;
  source: string;
  sourceTree: string;
  reviewedAssignmentSha256: string;
  runnerProfile: ProtectedRunnerProfile;
  /**
   * SHA-256 of the full launch binding: staged committed bytes, fixed operation and
   * arguments, policy, image, toolchain and runner profile. Required by the protected
   * launcher; when present it is part of both the request and context digests.
   */
  launchBindingSha256?: string;
  /**
   * Exact launch parameters shown to the approver (for example limits). Each is bound into
   * the request as `launch.<name>` and into the context digest.
   */
  launchParameters?: Readonly<Record<string, string>>;
}

export interface ProtectedApprovalIssue {
  approved: boolean;
  approvalId?: string;
  record?: ApprovalRecord;
  blocker: string;
}

export interface ProtectedApprovalConsumption { approvalId: string; record: ApprovalRecord }

export interface ProtectedApprovalOptions {
  ledgerRoot: string;
  approver?: Approver;
  ttlMs?: number;
  now?: () => number;
  /** Independent profile trust authority. Its absence or a false result denies issuance and consumption. */
  isRunnerProfileTrusted?: (profile: ProtectedRunnerProfile) => boolean;
  /**
   * OS-managed-principal authentication for ledger bytes. The key and seal
   * implementation must be protected from callers that can write the ledger.
   */
  ledgerIntegrity?: ProtectedLedgerIntegrity;
}

export interface ProtectedLedgerIntegrity {
  authenticate(payload: string): string;
  verify(payload: string, authentication: string): boolean;
}
function text(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${label} is invalid.`);
}

function validContext(context: ProtectedRunApprovalContext): void {
  for (const [label, value] of Object.entries({
    action: context.action, runId: context.runId, taskId: context.taskId, repository: context.repository,
    profileId: context.runnerProfile?.id,
  })) text(value, label);
  if (context.assignmentId !== undefined) text(context.assignmentId, 'assignmentId');
  for (const [label, value] of Object.entries({ base: context.base, baseTree: context.baseTree, source: context.source, sourceTree: context.sourceTree })) {
    if (!GIT_OBJECT.test(value)) throw new Error(`${label} must be a full lowercase Git object ID.`);
  }
  if (!SHA256.test(context.reviewedAssignmentSha256) || !SHA256.test(context.runnerProfile?.sha256) || !SHA256.test(context.runnerProfile?.identitySha256)) {
    throw new Error('Reviewed assignment and protected runner profile must use full lowercase SHA-256 identities.');
  }
  if (context.launchBindingSha256 !== undefined && !SHA256.test(context.launchBindingSha256)) throw new Error('Launch binding must use a full lowercase SHA-256 identity.');
  if (context.launchParameters !== undefined) {
    const entries = Object.entries(context.launchParameters);
    if (!entries.length || entries.length > 16) throw new Error('Launch parameters must name 1 to 16 values.');
    for (const [name, value] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name)) throw new Error('Launch parameter name is invalid.');
      text(value, `launch parameter ${name}`);
    }
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function requestFor(context: ProtectedRunApprovalContext): ApprovalRequest {
  validContext(context);
  return {
    action: 'local_execution',
    runId: context.runId,
    taskId: context.taskId,
    ...(context.assignmentId ? { assignmentId: context.assignmentId } : {}),
    repository: context.repository,
    revision: context.source,
    recipient: `protected-runner:${context.runnerProfile.id}`,
    bindings: {
      action: context.action,
      reviewedAssignment: context.reviewedAssignmentSha256,
      base: context.base,
      baseTree: context.baseTree,
      source: context.source,
      sourceTree: context.sourceTree,
      runnerProfile: context.runnerProfile.id,
      runnerProfileSha256: context.runnerProfile.sha256,
      runnerIdentitySha256: context.runnerProfile.identitySha256,
      ...(context.launchBindingSha256 ? { launchBinding: context.launchBindingSha256 } : {}),
      ...Object.fromEntries(Object.entries(context.launchParameters ?? {}).map(([name, value]) => [`launch.${name}`, value])),
    },
    summary: `Allow protected action ${context.action} for reviewed source ${context.source} with runner ${context.runnerProfile.id}${context.launchBindingSha256 ? ` and launch binding ${context.launchBindingSha256}` : ''}.`,
  };
}

interface LedgerGrant {
  version: 1;
  approvalId: string;
  requestDigest: string;
  contextDigest: string;
  record: ApprovalRecord;
  authentication: string;
}

function readGrant(path: string): LedgerGrant {
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > MAX_LEDGER_BYTES) throw new Error('Protected approval ledger entry is invalid or too large.');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    for (let read = -1; read !== 0 && length < bytes.length;) {
      read = readSync(descriptor, bytes, length, bytes.length - length, null);
      length += read;
    }
    if (length > stat.size) throw new Error('Protected approval ledger entry changed while it was read.');
    const grant = JSON.parse(bytes.subarray(0, length).toString('utf8')) as LedgerGrant;
    if (grant.version !== 1 || !ID.test(grant.approvalId) || !SHA256.test(grant.requestDigest) || !SHA256.test(grant.contextDigest) || grant.record?.status !== 'approved' || typeof grant.authentication !== 'string' || !grant.authentication || grant.authentication.length > 4096) throw new Error('Protected approval ledger entry is invalid.');
    return grant;
  } finally { closeSync(descriptor); }
}

/**
 * A separate, local one-use authority ledger for the protected-runner boundary.
 * Existing ApprovalRecord values remain evidence only and cannot be replayed here.
 * This class does not establish OS isolation and never starts a provider.
 */
export class ProtectedApprovalGate {
  readonly root: string;
  readonly #gate: ApprovalGate;
  readonly #now: () => number;
  readonly #trusted: ProtectedApprovalOptions['isRunnerProfileTrusted'];
  readonly #integrity: ProtectedApprovalOptions['ledgerIntegrity'];

  constructor(options: ProtectedApprovalOptions) {
    this.root = resolve(options.ledgerRoot);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    chmodSync(this.root, 0o700);
    this.#now = options.now ?? Date.now;
    this.#trusted = options.isRunnerProfileTrusted;
    this.#integrity = options.ledgerIntegrity;
    this.#gate = new ApprovalGate({ ...(options.approver ? { approver: options.approver } : {}), ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}), ...(options.now ? { now: options.now } : {}) });
  }

  async issue(context: ProtectedRunApprovalContext): Promise<ProtectedApprovalIssue> {
    try { validContext(context); } catch (error) { return { approved: false, blocker: error instanceof Error ? error.message : String(error) }; }
    let trusted = false;
    try { trusted = this.#trusted?.(context.runnerProfile) === true; } catch { trusted = false; }
    if (!trusted || !this.#integrity) return { approved: false, blocker: 'No trusted effective protected-runner profile and authenticated ledger authority are available; the approval was not issued.' };
    let outcome;
    try {
      outcome = await this.#gate.authorize((): ApprovalRequest[] => {
        let current = false;
        try { current = this.#trusted?.(context.runnerProfile) === true; } catch { current = false; }
        if (!current) throw new Error('Protected-runner profile is no longer trusted.');
        return [requestFor(context)];
      });
    } catch {
      return { approved: false, blocker: 'Protected-runner approval context could not be verified; the approval was not issued.' };
    }
    const record = outcome.records[0]!;
    if (!outcome.approved || record.status !== 'approved' || !record.expiresAt) return { approved: false, record, blocker: approvalBlocker(outcome.records) };
    const approvalId = randomUUID();
    const grant: Omit<LedgerGrant, 'authentication'> = {
      version: 1, approvalId, requestDigest: record.requestDigest,
      contextDigest: createHash('sha256').update(canonical(context)).digest('hex'), record,
    };
    let authentication: string;
    try { authentication = this.#integrity.authenticate(canonical(grant)); }
    catch { return { approved: false, record, blocker: 'Protected approval could not be authenticated by the runner principal; the approval was not issued.' }; }
    const sealed: LedgerGrant = { ...grant, authentication };
    const path = join(this.root, `${approvalId}.json`);
    writeFileSync(path, `${JSON.stringify(sealed, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    chmodSync(path, 0o600);
    return { approved: true, approvalId, record, blocker: '' };
  }

  /** Atomically claims a ledger entry. Invalid or stale requests do not consume it; replay never succeeds. */
  consume(approvalId: string, context: ProtectedRunApprovalContext): ProtectedApprovalConsumption {
    validContext(context);
    if (!ID.test(approvalId)) throw new Error('Protected approval id is invalid.');
    let trusted = false;
    try { trusted = this.#trusted?.(context.runnerProfile) === true; } catch { trusted = false; }
    if (!trusted || !this.#integrity) throw new Error('The effective protected-runner profile or authenticated ledger authority is not trusted.');
    const source = join(this.root, `${approvalId}.json`);
    const consumed = join(this.root, `${approvalId}.consumed.json`);
    if (existsSync(consumed)) throw new Error('Protected approval has already been consumed.');
    if (!existsSync(source)) throw new Error('Protected approval is not present.');
    const grant = readGrant(source);
    if (grant.approvalId !== approvalId) throw new Error('Protected approval id does not match its ledger entry.');
    const expectedContext = createHash('sha256').update(canonical(context)).digest('hex');
    if (grant.contextDigest !== expectedContext) throw new Error('Protected approval does not match the exact action, snapshot or runner profile.');
    const { authentication, ...payload } = grant;
    let authentic = false;
    try { authentic = this.#integrity.verify(canonical(payload), authentication); } catch { authentic = false; }
    if (!authentic) throw new Error('Protected approval ledger authentication is invalid.');
    if (grant.requestDigest !== grant.record.requestDigest || grant.requestDigest !== approvalDigest(requestFor(context))) throw new Error('Protected approval request binding is invalid.');
    const expiresAt = grant.record.expiresAt ? Date.parse(grant.record.expiresAt) : Number.NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= this.#now()) throw new Error('Protected approval has expired.');
    try { renameSync(source, consumed); }
    catch (error) {
      if (!existsSync(source)) throw new Error('Protected approval has already been consumed or is not present.');
      throw error;
    }
    return { approvalId, record: grant.record };
  }
}
