import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const temps: string[] = [];
afterEach(() => { for (const temp of temps.splice(0)) rmSync(temp, { recursive: true, force: true }); });

describe('ccon doctor: APM lock file', () => {
  // A fake APM CLI (a shell script) makes Doctor check the lock file. PATH otherwise holds node
  // and the system folders, where Doctor's `which` lookup lives.
  it.skipIf(process.platform === 'win32')('says the lock file is present without claiming its integrity, even when it is malformed (#139)', () => {
    const home = mkdtempSync(join(tmpdir(), 'cc-doctor-apm-'));
    temps.push(home);
    const bin = join(home, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'apm'), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, 'apm'), 0o755);
    const repo = join(home, 'repo'); mkdirSync(repo);
    writeFileSync(join(repo, 'apm.lock.yaml'), ': this is : not [valid yaml\n');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, CODE_CONDUCTOR_HOME: join(home, 'cc'), PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) };
    const run = spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'doctor', repo], { encoding: 'utf8', timeout: 60_000, env });
    expect(run.stdout).toContain('OK apm-lock: apm.lock.yaml is present; its integrity is not checked here (run `ccon apm-audit .`)');
    expect(run.stdout).not.toMatch(/^OK apm-lock$/m);
    // The malformed lock must not stop Doctor: the native inventory after it still reports.
    expect(run.stderr).not.toMatch(/YAMLParseError|at parse/);
    expect(run.stdout).toContain('INFO native-inventory: project agents=0');
  });

  it.skipIf(process.platform === 'win32')('does not call a folder named apm.lock.yaml a lock file (#139)', () => {
    const home = mkdtempSync(join(tmpdir(), 'cc-doctor-apm-'));
    temps.push(home);
    const bin = join(home, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'apm'), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, 'apm'), 0o755);
    const repo = join(home, 'repo'); mkdirSync(join(repo, 'apm.lock.yaml'), { recursive: true });
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, CODE_CONDUCTOR_HOME: join(home, 'cc'), PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) };
    const run = spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'doctor', repo], { encoding: 'utf8', timeout: 60_000, env });
    expect(run.stdout).toContain('WARN apm-lock: no apm.lock.yaml');
  });
});
