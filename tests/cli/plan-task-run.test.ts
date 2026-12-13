import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const temps: string[] = [];
afterEach(() => { for (const temp of temps.splice(0)) rmSync(temp, { recursive: true, force: true }); });

// Plan a Task in VS Code runs `ccon run` without --execute. This checks what that does with the
// built CLI: it records a planned run and changes nothing else. A fake Claude Code that only
// answers --version makes a client eligible; planning never starts it.
function setup() {
  const temp = mkdtempSync(join(tmpdir(), 'cc-plan-run-'));
  temps.push(temp);
  const bin = join(temp, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), ['#!/bin/sh', 'if [ "$1" = "--version" ]; then echo "1.0.0 (Claude Code)"; exit 0; fi', 'exit 1', ''].join('\n'));
  chmodSync(join(bin, 'claude'), 0o755);
  const repo = join(temp, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  git('init', '-q'); writeFileSync(join(repo, 'README.md'), '# r\n');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'init');
  const home = join(temp, 'home');
  const cli = (...args: string[]) => spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, CODE_CONDUCTOR_HOME: home } });
  return { repo, home, cli, git };
}

describe('ccon run without --execute, as Plan a Task uses it', () => {
  it.skipIf(process.platform === 'win32')('records a planned run, executes nothing and creates no worktree folder (#139)', () => {
    const { repo, home, cli, git } = setup();
    const result = cli('run', '--repo', '.', '--risk', 'R1', '--objective', 'Add a test for subtract()');
    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.execute).toBe(false);
    expect(output.mergeDecision).toBeUndefined();
    expect(output.worktrees).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(home, 'runs', output.runId, 'manifest.json'), 'utf8'));
    expect(manifest.task.objective).toBe('Add a test for subtract()');
    expect(manifest.assignments.length).toBeGreaterThan(0);
    expect(manifest.results).toEqual([]);
    expect(readFileSync(join(home, 'runs', output.runId, 'events.jsonl'), 'utf8')).toContain('"type":"run.planned"');
    expect(existsSync(join(home, 'worktrees'))).toBe(false);
    expect(readdirSync(join(home, 'runs'))).toEqual([output.runId]);
    expect(git('status', '--porcelain').stdout).toBe('');
    expect(git('worktree', 'list').stdout.trim().split('\n')).toHaveLength(1);
  });

  it.skipIf(process.platform === 'win32')('treats an objective that reads "--execute" as text, not as the flag (#139)', () => {
    const { home, cli } = setup();
    const result = cli('run', '--repo', '.', '--risk', 'R0', '--objective', '--execute');
    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.execute).toBe(false);
    expect(JSON.parse(readFileSync(join(home, 'runs', output.runId, 'manifest.json'), 'utf8')).task.objective).toBe('--execute');
    expect(existsSync(join(home, 'worktrees'))).toBe(false);
  });
});
