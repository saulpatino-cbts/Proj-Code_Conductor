import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareFiles, driftCount, lastVerifiedInstall, packInventory, packInventoryText, projectionDrift } from '../../apps/vscode/src/pack-inventory.js';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
import { createTestSymlink } from '../helpers/symlinks.js';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const pin = 'a'.repeat(40);
function root() { const value = mkdtempSync(join(tmpdir(), 'cc-packs-')); roots.push(value); return value; }
function manifest(directory: string) { writeFileSync(join(directory, 'apm.yml'), `targets: [codex]\ndependencies:\n  apm: [hybridcloudworks/Proj-AgentPacks/example-pack#${pin}]\n`); }
function lock(directory: string, commit = pin) { writeFileSync(join(directory, 'apm.lock.yaml'), `lockfile_version: '1'\napm_version: 0.33.0\ndependencies:\n- repo_url: hybridcloudworks/proj-agentpacks\n  host: github.com\n  materialization_repo_url: hybridcloudworks/Proj-AgentPacks\n  virtual_path: example-pack\n  resolved_commit: ${commit}\n  version: 1.0.0\n  deployed_files: [.codex/agents/example.md]\n`); }
describe('optional pack inventory', () => {
  it('works without APM or packaging and starts no process or writes', () => {
    const directory = root(); expect(packInventory(directory)).toEqual({ targets: [], packs: [], diagnostics: [], manifestSha256: undefined, lockSha256: undefined, apmVersion: undefined });
    expect(packInventoryText(directory)).toContain('No install, audit, hook, provider or MCP process was started. No files were written.');
  });
  it('distinguishes declarations, locked pins and drift without claiming integrity', () => {
    const directory = root(); manifest(directory);
    expect(packInventory(directory).packs[0]?.state).toBe('declared');
    lock(directory);
    const inventory = packInventory(directory);
    expect(inventory.packs[0]).toMatchObject({ state: 'locked', commit: pin, version: '1.0.0', projections: ['.codex/agents/example.md'] });
    expect(inventory.manifestSha256).toMatch(/^[a-f0-9]{64}$/);
    const text = packInventoryText(directory, inventory, undefined);
    expect(text).toContain('Last passing audit: none that still applies is recorded for this repository');
    expect(text).toContain('Lock presence and matching pins do not establish integrity or execution authority.');
    expect(text).toContain('Files against the lock: the lock records no hashes for this pack.');
    lock(directory, 'b'.repeat(40)); expect(packInventory(directory).packs[0]?.state).toBe('mismatch');
  });
  it('compares deployed files with the lock\'s recorded hashes without following symlinks, and says how to remediate', () => {
    const directory = root(); manifest(directory);
    const files = { '.codex/agents/same.toml': 'same\n', '.codex/agents/edited.toml': 'original\n', '.codex/agents/gone.toml': 'gone\n', '.codex/agents/linked.toml': 'linked\n' };
    const hashes = Object.entries(files).map(([path, text]) => `    ${path}: sha256:${sha(text)}`).join('\n');
    writeFileSync(join(directory, 'apm.lock.yaml'), `lockfile_version: '1'\napm_version: 0.40.0\ndependencies:\n- repo_url: hybridcloudworks/proj-agentpacks\n  host: github.com\n  materialization_repo_url: hybridcloudworks/Proj-AgentPacks\n  virtual_path: example-pack\n  resolved_commit: ${pin}\n  version: 1.0.0\n  deployed_files: [${[...Object.keys(files), '.codex/agents', '.codex/agents/unhashed.toml'].join(', ')}]\n  deployed_file_hashes:\n${hashes}\n`);
    mkdirSync(join(directory, '.codex/agents'), { recursive: true });
    writeFileSync(join(directory, '.codex/agents/same.toml'), files['.codex/agents/same.toml']);
    writeFileSync(join(directory, '.codex/agents/edited.toml'), 'edited by hand\n');
    // Identical bytes behind a symlink must not count as matching: the comparison never follows links.
    const outside = join(root(), 'linked.toml'); writeFileSync(outside, files['.codex/agents/linked.toml']);
    const linked = createTestSymlink(outside, join(directory, '.codex/agents/linked.toml'), 'file');
    const drift = projectionDrift(directory, packInventory(directory).packs[0]!)!;
    expect(drift).toMatchObject({ checked: 2, changed: ['.codex/agents/edited.toml'], limited: false });
    expect(drift.missing).toEqual(linked ? ['.codex/agents/gone.toml'] : ['.codex/agents/gone.toml', '.codex/agents/linked.toml']);
    expect(drift.unreadable).toEqual(linked ? ['.codex/agents/linked.toml'] : []);
    expect(driftCount(drift)).toBe(3);
    // The folder entry is covered by the hashes of the files in it; the file listed without a hash is not compared.
    expect(drift.unhashed).toBe(1);
    const text = packInventoryText(directory, packInventory(directory), undefined);
    expect(text).toContain('1 listed without a hash (not compared)');
    expect(text).toContain('Files against the lock: 2 checked, 1 changed');
    expect(text).toContain('  Changed: .codex/agents/edited.toml');
    expect(text).toContain('  Missing: .codex/agents/gone.toml');
    expect(text).toContain('Remediation: restore these files from version control, or plan Update or Remove for this pack.');
    expect(compareFiles(directory, { '../escape': 'a'.repeat(64), '/abs': 'a'.repeat(64) }).unreadable).toEqual(['../escape', '/abs']);
  });
  it.skipIf(process.platform !== 'win32')('trusts no evidence on Windows, where its ownership cannot be established', () => {
    const directory = root(); const evidence = root();
    writeFileSync(join(evidence, '2026-12-10T10-00-00-000Z-cccccccccccc.json'), JSON.stringify({ version: 1, repository: realpathSync(directory), planDigest: 'c'.repeat(64), action: 'add', pack: 'p', written: [{ path: 'a.md', operation: 'add', sha256: 'a'.repeat(64) }], audit: { status: 0, outputSha256: 'd'.repeat(64) }, phase: 'installed', updatedAt: '2026-12-10T10:00:00.000Z' }));
    expect(lastVerifiedInstall(directory, evidence)).toBeUndefined();
  });
  it('holds each read to what is left of the shared allowance', () => {
    const directory = root(); writeFileSync(join(directory, 'big.md'), '123456789\n');
    const budget = { files: 10, bytes: 3 };
    const drift = compareFiles(directory, { 'big.md': sha('123456789\n') }, budget);
    // Not reported as a match, and the allowance is not overdrawn.
    expect(drift).toMatchObject({ checked: 0, changed: [], limited: true });
    expect(budget.bytes).toBe(3);
    expect(compareFiles(directory, { 'big.md': sha('123456789\n') }, { files: 10, bytes: 64 })).toMatchObject({ checked: 1, changed: [], limited: false });
  });
  it.skipIf(process.platform === 'win32')('reports the newest passing audit for this repository from the evidence records, and whether its files changed since', () => {
    const directory = root(); manifest(directory); lock(directory);
    const evidence = root();
    const written = '.codex/agents/example.md';
    mkdirSync(join(directory, '.codex/agents'), { recursive: true }); writeFileSync(join(directory, written), 'deployed\n');
    const removed = '.codex/agents/retired.md';
    const record = (digit: string) => ({ version: 1, repository: realpathSync(directory), planDigest: digit.repeat(64), action: 'add', pack: `hybridcloudworks/Proj-AgentPacks/example-pack#${pin}`, written: [{ path: written, operation: 'add', sha256: sha('deployed\n') }, { path: removed, operation: 'remove' }], audit: { status: 0, outputSha256: 'd'.repeat(64) } });
    // Owner-only, as the writer creates evidence.
    const put = (name: string, value: object, mode = 0o600) => { writeFileSync(join(evidence, name), JSON.stringify(value), { mode }); chmodSync(join(evidence, name), mode); };
    chmodSync(evidence, 0o700);
    put('2026-12-10T10-00-00-000Z-cccccccccccc.json', { ...record('c'), phase: 'installed', updatedAt: '2026-12-10T10:00:00.000Z' });
    // Newer, but each disqualified: another repository, a restore, a failed audit, a name that is not a record's,
    // a digest that is not the one its name carries, an entry without an operation, and a record others can read.
    put('2026-12-11T10-00-00-000Z-aaaaaaaaaaaa.json', { ...record('a'), repository: '/elsewhere', phase: 'installed', updatedAt: '2026-12-11T10:00:00.000Z' });
    put('2026-12-12T10-00-00-000Z-bbbbbbbbbbbb.json', { ...record('b'), phase: 'restored', updatedAt: '2026-12-12T10:00:00.000Z' });
    put('2026-12-12T11-00-00-000Z-dddddddddddd.json', { ...record('d'), phase: 'installed', audit: { status: 1, outputSha256: 'e'.repeat(64) }, updatedAt: '2026-12-12T11:00:00.000Z' });
    put('2026-12-13-latest.json', { ...record('c'), phase: 'installed', updatedAt: '2026-12-13T00:00:00.000Z' });
    put('2026-12-13T01-00-00-000Z-eeeeeeeeeeee.json', { ...record('f'), phase: 'installed', updatedAt: '2026-12-13T01:00:00.000Z' });
    put('2026-12-13T02-00-00-000Z-111111111111.json', { ...record('1'), written: [{ path: written, sha256: sha('deployed\n') }], phase: 'installed', updatedAt: '2026-12-13T02:00:00.000Z' });
    put('2026-12-13T03-00-00-000Z-222222222222.json', { ...record('2'), phase: 'installed', updatedAt: '2026-12-13T03:00:00.000Z' }, 0o644);
    // A record without the version the writer sets, and one naming the same path twice.
    put('2026-12-13T03-10-00-000Z-444444444444.json', { ...record('4'), version: undefined, phase: 'installed', updatedAt: '2026-12-13T03:10:00.000Z' });
    put('2026-12-13T03-20-00-000Z-555555555555.json', { ...record('5'), written: [{ path: written, operation: 'add', sha256: sha('deployed\n') }, { path: written, operation: 'remove' }], phase: 'installed', updatedAt: '2026-12-13T03:20:00.000Z' });
    const verified = lastVerifiedInstall(directory, evidence);
    expect(verified).toMatchObject({ at: '2026-12-10T10:00:00.000Z', planDigest: 'c'.repeat(64), action: 'add', files: { [written]: sha('deployed\n'), [removed]: null } });
    expect(lastVerifiedInstall(directory, join(evidence, 'missing'))).toBeUndefined();
    expect(packInventoryText(directory, packInventory(directory), verified)).toContain(`Last passing audit: 2026-12-10T10:00:00.000Z, after applying plan ${'c'.repeat(12)} (add hybridcloudworks/Proj-AgentPacks/example-pack#${pin}); the 2 file(s) that apply changed are unchanged since.`);
    writeFileSync(join(directory, written), 'edited\n');
    expect(packInventoryText(directory, packInventory(directory), verified)).toContain('1 of the 2 file(s) that apply changed differ since, so it no longer describes them');
    // A file the apply removed coming back is a change too.
    writeFileSync(join(directory, written), 'deployed\n'); writeFileSync(join(directory, removed), 'back again\n');
    expect(packInventoryText(directory, packInventory(directory), verified)).toContain('1 of the 2 file(s) that apply changed differ since');
    // A newer apply left for inspection voids the older pass: none is reported, not the stale one.
    put('2026-12-13T04-00-00-000Z-333333333333.json', { ...record('3'), phase: 'needs-inspection', updatedAt: '2026-12-13T04:00:00.000Z' });
    expect(lastVerifiedInstall(directory, evidence)).toBeUndefined();
    expect(packInventoryText(directory, packInventory(directory), undefined)).toContain('Last passing audit: none that still applies is recorded for this repository');
  });
  it.skipIf(process.platform === 'win32')('trusts no evidence folder that others can write to', () => {
    const directory = root(); manifest(directory); lock(directory);
    const evidence = root();
    const name = '2026-12-10T10-00-00-000Z-cccccccccccc.json';
    writeFileSync(join(evidence, name), JSON.stringify({ version: 1, repository: realpathSync(directory), planDigest: 'c'.repeat(64), action: 'add', pack: 'p', written: [{ path: 'a.md', operation: 'add', sha256: 'a'.repeat(64) }], audit: { status: 0, outputSha256: 'd'.repeat(64) }, phase: 'installed', updatedAt: '2026-12-10T10:00:00.000Z' }), { mode: 0o600 });
    chmodSync(evidence, 0o700);
    expect(lastVerifiedInstall(directory, evidence)).toBeDefined();
    // A forged pass dropped into a shared folder must not show as an audit.
    chmodSync(evidence, 0o777);
    expect(lastVerifiedInstall(directory, evidence)).toBeUndefined();
  });
  it('reads the empty format-2 lock APM leaves after removing the last package in place', () => {
    const directory = root();
    writeFileSync(join(directory, 'apm.yml'), 'targets: [codex]\ndependencies:\n  apm: []\n');
    writeFileSync(join(directory, 'apm.lock.yaml'), "lockfile_version: '2'\napm_version: 0.40.0\nmanifest_targets:\n- codex\ndependencies: []\ndeployments: []\n");
    expect(packInventory(directory)).toMatchObject({ packs: [], diagnostics: [], apmVersion: '0.40.0' });
    writeFileSync(join(directory, 'apm.lock.yaml'), "lockfile_version: '2'\napm_version: 0.40.0\ndependencies:\n- virtual_path: example-pack\n");
    expect(packInventory(directory).diagnostics).toEqual(['APM metadata could not be read safely. Check syntax, symlinks and the 1 MiB file limit.']);
  });
  it('refuses malformed/oversized/symlinked metadata and does not echo parser secrets', (context) => {
    const directory = root(); const path = join(directory, 'apm.yml');
    for (const input of ['targets: [secret-private-token', 'x'.repeat(1048577)]) {
      writeFileSync(path, input); const inventory = packInventory(directory);
      expect(inventory.diagnostics).toHaveLength(1); expect(packInventoryText(directory)).not.toContain('secret-private-token');
    }
    rmSync(path); const target = join(directory, 'target'); writeFileSync(target, 'targets: []');
    if (!createTestSymlink(target, path, 'file')) context.skip('This Windows environment does not permit creating symbolic links.');
    expect(packInventory(directory).diagnostics).toHaveLength(1);
  });
  it('diagnoses malformed fields and refuses a foreign lock host', () => {
    const directory = root();
    for (const input of ['dependencies: [bad]', 'targets: codex']) {
      writeFileSync(join(directory, 'apm.yml'), input);
      expect(packInventory(directory).diagnostics).toHaveLength(1);
    }
    manifest(directory); lock(directory);
    const path = join(directory, 'apm.lock.yaml');
    writeFileSync(path, readFileSync(path, 'utf8').replace('host: github.com', 'host: gitlab.com'));
    expect(packInventory(directory).packs[0]?.state).toBe('mismatch');
  });
  it('does not log private YAML tag warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const directory = root();
    try {
      writeFileSync(join(directory, 'apm.yml'), 'targets: !private-marker [codex]\n');
      expect(packInventory(directory).diagnostics).toHaveLength(1);
      manifest(directory); lock(directory);
      const path = join(directory, 'apm.lock.yaml');
      writeFileSync(path, readFileSync(path, 'utf8').replace('resolved_commit: ', 'resolved_commit: !unsupported '));
      const inventory = packInventory(directory);
      expect(inventory.diagnostics).toHaveLength(1);
      expect(inventory.packs.some((pack) => pack.state === 'locked')).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); }
  });
  it('rejects unpinned and unreviewed sources without treating their text as provenance', () => {
    const directory = root(); writeFileSync(join(directory, 'apm.yml'), 'dependencies:\n  apm: [https://attacker.invalid/private-token]\n');
    const inventory = packInventory(directory); expect(inventory.packs[0]?.state).toBe('unsupported');
    expect(packInventoryText(directory)).not.toContain('private-token');
  });
});
