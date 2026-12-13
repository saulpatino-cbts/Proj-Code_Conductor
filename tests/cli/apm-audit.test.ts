import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SUPPORTED_APM_VERSION } from '../../packages/apm-adapter/src/pins.js';

const temps: string[] = [];
afterEach(() => { for (const temp of temps.splice(0)) rmSync(temp, { recursive: true, force: true }); });

/**
 * `ccon apm-audit` on a host without bubblewrap: PATH holds only a fake APM CLI (node is started by
 * absolute path), so the sandboxed reviewed-policy audit is unavailable and the command falls back to
 * the repository's own policy, saying so, or refuses when there is none. The sandboxed audit itself
 * needs real APM and bubblewrap and is verified on Linux outside this suite.
 */
function run(policy: 'none' | 'file' | 'symlink') {
  const home = mkdtempSync(join(tmpdir(), 'cc-apm-audit-'));
  temps.push(home);
  const bin = join(home, 'bin'); mkdirSync(bin);
  // The fake audit also prints a terminal escape sequence, which must not reach the terminal raw.
  writeFileSync(join(bin, 'apm'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Agent Package Manager (APM) CLI version ${SUPPORTED_APM_VERSION}"; exit 0; fi\necho "fake native audit: $*"\nprintf '\\033]0;hijacked title\\007done\\n'\nexit 0\n`);
  chmodSync(join(bin, 'apm'), 0o755);
  const repo = join(home, 'repo'); mkdirSync(repo);
  if (policy === 'file') writeFileSync(join(repo, 'apm-policy.yml'), 'name: own\n');
  if (policy === 'symlink') { writeFileSync(join(home, 'elsewhere.yml'), 'name: elsewhere\n'); symlinkSync(join(home, 'elsewhere.yml'), join(repo, 'apm-policy.yml')); }
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, CODE_CONDUCTOR_HOME: join(home, 'cc'), PATH: bin };
  return spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'apm-audit', repo], { encoding: 'utf8', timeout: 60_000, env });
}
const posix = process.platform !== 'win32';

describe('ccon apm-audit without bubblewrap', () => {
  it.skipIf(!posix)('refuses, starting nothing, when the repository has no apm-policy.yml', () => {
    const result = run('none');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('ERROR apm.policy: this repository has no apm-policy.yml');
    expect(result.stderr).toContain('No audit was started.');
    expect(result.stdout).not.toContain('fake native audit');
  });
  it.skipIf(!posix)('does not accept a symlinked apm-policy.yml as the repository\'s own policy', () => {
    const result = run('symlink');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('a symlink or folder is not accepted');
    expect(result.stdout).not.toContain('fake native audit');
  });
  it.skipIf(!posix)('labels a fallback to the repository\'s own policy as unsandboxed, and sanitizes its output', () => {
    const result = run('file');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Native audit with this repository\'s own apm-policy.yml, without a sandbox');
    expect(result.stdout).toContain('fake native audit: audit --ci --policy ./apm-policy.yml');
    expect(result.stdout).not.toContain('reviewed pack policy (the one applying a plan uses)');
    expect(result.stdout).not.toContain('\u001b');
    expect(result.stdout).not.toContain('\u0007');
  });
});
