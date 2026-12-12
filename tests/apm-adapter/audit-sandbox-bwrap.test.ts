import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditRepositoryReadOnly } from '../../packages/apm-adapter/src/projection-preview.js';

// Runs the real sandbox. Skipped where bubblewrap is missing or the host refuses user namespaces.
const bwrapWorks = process.platform === 'linux'
  && spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-user', '--', '/bin/true'], { stdio: 'ignore' }).status === 0;
// Stands in for APM: the audit passes only if it can read the repository and cannot write to it.
const FAKE_APM = `#!/bin/sh
case "$1" in
  --version) echo 'Agent Package Manager (APM) CLI version 0.40.0 (bd170df)' ;;
  audit) test -f ./marker || exit 3; if touch ./write-probe 2>/dev/null; then exit 4; fi ;;
  *) exit 2 ;;
esac
`;
const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe.skipIf(!bwrapWorks)('read-only deployment audit in the real sandbox', () => {
  it('sees, but cannot write to, a repository inside the home folder', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'cc-audit-bwrap-')); roots.push(temp);
    const home = join(temp, 'home'); const repository = join(home, 'repo'); const bin = join(temp, 'bin');
    mkdirSync(repository, { recursive: true }); mkdirSync(bin);
    writeFileSync(join(repository, 'marker'), 'deployed\n');
    writeFileSync(join(bin, 'apm'), FAKE_APM); chmodSync(join(bin, 'apm'), 0o755);
    vi.stubEnv('HOME', home);
    vi.stubEnv('CODE_CONDUCTOR_HOME', join(home, '.code-conductor'));
    vi.stubEnv('PATH', [bin, ...(process.env.PATH ?? '').split(':').filter((entry) => entry.startsWith('/'))].join(':'));
    const audit = await auditRepositoryReadOnly(repository);
    expect(audit).toMatchObject({ status: 0, passed: true });
    expect(existsSync(join(repository, 'write-probe'))).toBe(false);
    expect(readdirSync(repository)).toEqual(['marker']);
    expect(readdirSync(join(home, '.code-conductor', 'tmp'))).toEqual([]);
  });
});
