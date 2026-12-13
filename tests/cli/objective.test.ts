import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTask } from '../../packages/runtime/src/planner.js';

// Runs the built CLI against a private, throwaway run store.
const HOME = mkdtempSync(join(tmpdir(), 'cc-objective-cli-'));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));
const cli = (...args: string[]) => spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), ...args], { encoding: 'utf8', env: { ...process.env, CODE_CONDUCTOR_HOME: HOME } });

describe('task objectives', () => {
  it('refuses plan and run when the objective is empty or only whitespace, before anything is stored', () => {
    for (const command of ['plan', 'run']) {
      for (const objective of ['', '   ', '\t \n ']) {
        const result = cli(command, '--repo', '.', '--risk', 'R0', '--objective', objective);
        expect(result.status, `${command} ${JSON.stringify(objective)}`).toBe(2);
        expect(result.stderr).toContain(`ERROR ${command}.objective_required: --objective is required and must contain text, not only spaces.`);
      }
    }
    expect(existsSync(join(HOME, 'runs'))).toBe(false);
  });

  it('plans the objective without its surrounding whitespace', () => {
    const result = cli('plan', '--repo', '.', '--risk', 'R0', '--objective', '  Add a test for subtract()  ');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).task.objective).toBe('Add a test for subtract()');
  });

  it('never creates a task with a blank objective, whoever calls it', () => {
    expect(() => createTask(' \n\t ', 'R1')).toThrow(/must contain text/);
    expect(createTask('  Fix it ', 'R1').objective).toBe('Fix it');
  });
});
