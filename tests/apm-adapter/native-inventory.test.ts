import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inventoryNativeCustomizations } from '../../packages/apm-adapter/src/index.js';
import { createTestSymlink } from '../helpers/symlinks.js';

const created: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cc-inventory-'));
  created.push(dir);
  return dir;
}
function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('provider-native inventory', () => {
  it('discovers agents and skills across ecosystems and scopes with names from frontmatter, TOML, or filename', () => {
    const repo = scratch();
    const home = scratch();
    write(join(repo, '.claude/agents/arch.md'), '---\nname: azure-architect\ndescription: Azure\n---\nbody\n');
    write(join(repo, '.github/agents/pr-reviewer.agent.md'), '---\ndescription: no name field\n---\nbody\n');
    write(join(repo, '.codex/agents/cost.toml'), 'name = "cost-analyzer"\ndescription = "FinOps"\ndeveloper_instructions = """x"""\n');
    write(join(repo, '.agents/skills/handoff/SKILL.md'), '---\nname: handoff-contract\ndescription: d\n---\n');
    write(join(home, '.copilot/agents/docs.agent.md'), '---\nname: docs-writer\ndescription: d\n---\n');
    write(join(home, '.claude/skills/review/SKILL.md'), '---\nname: review\ndescription: d\n---\n');

    const inventory = inventoryNativeCustomizations(repo, home);
    const summary = inventory.entries.map((entry) => `${entry.scope}:${entry.ecosystem}:${entry.kind}:${entry.name}`).sort();
    expect(summary).toEqual([
      'project:agent-skills:skill:handoff-contract',
      'project:claude:agent:azure-architect',
      'project:codex:agent:cost-analyzer',
      'project:copilot:agent:pr-reviewer',
      'user:claude:skill:review',
      'user:copilot:agent:docs-writer',
    ]);
    expect(inventory.lockPresent).toBe(false);
    expect(inventory.unmanagedProjectPaths).toEqual([]);
  });

  it('marks project files APM did not deploy as unmanaged using the lockfile', () => {
    const repo = scratch();
    write(join(repo, '.claude/agents/conductor.md'), '---\nname: conductor\ndescription: d\n---\n');
    write(join(repo, '.claude/agents/handmade.md'), '---\nname: handmade\ndescription: d\n---\n');
    write(join(repo, 'apm.lock.yaml'), "lockfile_version: '1'\nlocal_deployed_files:\n- .claude/agents/conductor.md\n");

    const inventory = inventoryNativeCustomizations(repo, scratch());
    const byName = Object.fromEntries(inventory.entries.map((entry) => [entry.name, entry.managedByApm]));
    expect(byName).toEqual({ conductor: true, handmade: false });
    expect(inventory.unmanagedProjectPaths).toEqual(['.claude/agents/handmade.md']);
  });

  it('counts files an installed dependency deployed as managed, however the lock records them', () => {
    const repo = scratch();
    for (const name of ['from-dependency', 'from-deployments', 'handmade']) write(join(repo, `.claude/agents/${name}.md`), `---\nname: ${name}\ndescription: d\n---\n`);
    write(join(repo, 'apm.lock.yaml'), [
      "lockfile_version: '1'",
      'dependencies:',
      '- name: github-expert-engineer',
      '  deployed_files:',
      '  - .claude/agents/from-dependency.md',
      'deployments:',
      '- kind: project-relative',
      '  value: .claude/agents/from-deployments.md',
      '- kind: user',
      '  value: .claude/agents/handmade.md',
      'local_deployed_files: []',
      '',
    ].join('\n'));
    const inventory = inventoryNativeCustomizations(repo, scratch());
    const byName = Object.fromEntries(inventory.entries.map((entry) => [entry.name, entry.managedByApm]));
    expect(byName).toEqual({ 'from-dependency': true, 'from-deployments': true, handmade: false });
    expect(inventory.unmanagedProjectPaths).toEqual(['.claude/agents/handmade.md']);
  });

  it('reads front matter names line by line, in linear time', () => {
    const repo = scratch();
    write(join(repo, '.claude/agents/quoted.md'), '---\nname: "Quoted Agent"\ndescription: d\n---\n');
    // An empty name falls back to the filename instead of taking the next line as the name.
    write(join(repo, '.claude/agents/empty.md'), '---\nname:\ndescription: d\n---\n');
    write(join(repo, '.claude/agents/comment.md'), '---\nname: guessed # note\ndescription: d\n---\n');
    // Spaces then `#`: cubic for the regular expression this replaces (about 27 s at this
    // size, against milliseconds), so a regression fails by the timeout.
    write(join(repo, '.claude/agents/spaces.md'), `---\nname:${' '.repeat(3000)}#\ndescription: d\n---\n`);
    const names = inventoryNativeCustomizations(repo, scratch()).entries.map((entry) => entry.name).sort();
    expect(names).toEqual(['Quoted Agent', 'comment', 'empty', 'spaces']);
  });

  it('never follows symlinks out of the scanned directories', (context) => {
    const repo = scratch();
    const outside = scratch();
    write(join(outside, 'secret.md'), '---\nname: escaped\ndescription: d\n---\n');
    mkdirSync(join(repo, '.claude/agents'), { recursive: true });
    if (!createTestSymlink(outside, join(repo, '.claude/agents/linked'), 'dir')) context.skip('This Windows environment does not permit creating symbolic links.');
    const inventory = inventoryNativeCustomizations(repo, scratch());
    expect(inventory.entries.map((entry) => entry.name)).not.toContain('escaped');
  });
  it('does not scan a project folder that is itself a symlink, or one under a symlinked parent', (context) => {
    const repo = scratch();
    const outside = scratch();
    write(join(outside, 'skills/escaped/SKILL.md'), '---\nname: escaped-root\ndescription: d\n---\n');
    write(join(outside, 'agents/escaped.md'), '---\nname: escaped-parent\ndescription: d\n---\n');
    if (!createTestSymlink(outside, join(repo, '.agents'), 'dir')) context.skip('This Windows environment does not permit creating symbolic links.');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    createTestSymlink(join(outside, 'agents'), join(repo, '.claude/agents'), 'dir');
    const names = inventoryNativeCustomizations(repo, scratch()).entries.map((entry) => entry.name);
    expect(names).not.toContain('escaped-root');
    expect(names).not.toContain('escaped-parent');
  });
  it('reads the lock bounded and never through a symlink, and survives a malformed lock', (context) => {
    const repo = scratch();
    write(join(repo, '.claude/agents/arch.md'), '---\nname: arch\ndescription: d\n---\n');
    // A malformed lock used to throw out of the inventory (and so out of `ccon doctor`).
    writeFileSync(join(repo, 'apm.lock.yaml'), ': this is : not [valid yaml\n');
    expect(inventoryNativeCustomizations(repo, scratch())).toMatchObject({ lockPresent: true, unmanagedProjectPaths: ['.claude/agents/arch.md'] });
    // A lock that claims the file but lives outside the repository is not read.
    const outside = join(scratch(), 'apm.lock.yaml');
    writeFileSync(outside, 'local_deployed_files: [.claude/agents/arch.md]\n');
    rmSync(join(repo, 'apm.lock.yaml'));
    if (!createTestSymlink(outside, join(repo, 'apm.lock.yaml'), 'file')) context.skip('This Windows environment does not permit creating symbolic links.');
    expect(inventoryNativeCustomizations(repo, scratch()).unmanagedProjectPaths).toEqual(['.claude/agents/arch.md']);
  });
});
