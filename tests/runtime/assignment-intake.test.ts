import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareExecutionAssignment, verifyExecutionAssignment } from '../../packages/runtime/src/assignment-intake.js';

const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cc-intake-'));
  temporary.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = (message: string) => git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message);
  git('init', '-q');
  writeFileSync(join(root, 'readme.txt'), 'base\n');
  git('add', 'readme.txt'); commit('base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'readme.txt'), 'reviewable change\n');
  git('add', 'readme.txt'); commit('source');
  const source = git('rev-parse', 'HEAD');
  const manifest = join(root, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({
    runId: 'old', task: { id: 'old', objective: 'Do not implement', acceptanceCriteria: [], constraints: [], risk: 'R3', createdAt: '2026-01-01T00:00:00Z' },
    assignments: [], results: [], gates: [],
  }));
  const input = {
    objective: 'Implement the new assignment', acceptanceCriteria: ['Run local checks'], constraints: ['No cloud changes'], risk: 'R3',
    provenance: { manifest }, source: { repository: root, base, commit: source },
  };
  const file = join(root, 'assignment.json');
  const save = () => writeFileSync(file, JSON.stringify(input));
  save();
  return { root, git, commit, base, source, manifest, input, file, save };
}

describe('review-only assignment intake', () => {
  it('keeps the original manifest as provenance and binds the distinct assignment and committed source', () => {
    const f = fixture();
    const original = readFileSync(f.manifest);
    const prepared = prepareExecutionAssignment(f.file);
    expect(prepared.assignment).toMatchObject({
      status: 'review_only', objective: 'Implement the new assignment',
      acceptanceCriteria: ['Run local checks'], constraints: ['No cloud changes'],
      provenance: { role: 'historical evidence only; not execution authority' },
      source: { base: f.base, commit: f.source, changedFiles: ['readme.txt'] },
      execution: expect.stringContaining('blocked'),
    });
    expect(readFileSync(f.manifest)).toEqual(original);
    expect(() => verifyExecutionAssignment(f.file, prepared.sha256)).not.toThrow();
    f.input.objective = 'Different assignment'; f.save();
    expect(() => verifyExecutionAssignment(f.file, prepared.sha256)).toThrow(/changed since review/);
  });

  it('rejects altered provenance, source revisions and invalid assignment content', () => {
    const f = fixture();
    const prepared = prepareExecutionAssignment(f.file);
    writeFileSync(f.manifest, `${readFileSync(f.manifest, 'utf8')}\n`);
    expect(() => verifyExecutionAssignment(f.file, prepared.sha256)).toThrow(/changed since review/);
    f.input.source.commit = 'HEAD'; f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/full lowercase/);
    f.input.source.commit = f.source; f.input.acceptanceCriteria = []; f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/Acceptance criteria/);
  });

  it('invalidates review when the base or Git control state changes', () => {
    const f = fixture();
    const prepared = prepareExecutionAssignment(f.file);
    f.input.source.base = f.source; f.save();
    expect(() => verifyExecutionAssignment(f.file, prepared.sha256)).toThrow(/changed since review/);
    f.input.source.base = f.base; f.save();
    f.git('config', 'test.intake', 'changed');
    expect(() => verifyExecutionAssignment(f.file, prepared.sha256)).toThrow(/changed since review/);
  });

  it('rejects sensitive paths and changed symlinks', () => {
    const f = fixture();
    writeFileSync(join(f.root, '.env'), 'not-a-secret\n');
    f.git('add', '.env'); f.commit('sensitive path');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/Sensitive repository paths/);
    const link = fixture();
    const blob = link.git('hash-object', '-w', 'readme.txt');
    link.git('update-index', '--add', '--cacheinfo', `120000,${blob},link`); link.commit('link');
    link.input.source.commit = link.git('rev-parse', 'HEAD'); link.save();
    expect(() => prepareExecutionAssignment(link.file)).toThrow(/symlinks/);
  });

  it('rejects credential-like and special content that is unchanged from the base', () => {
    const f = fixture();
    writeFileSync(join(f.root, 'retained.txt'), 'AK' + 'IA' + 'Y'.repeat(16));
    f.git('add', 'retained.txt'); f.commit('retained source');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/credential-like/);
    f.git('rm', 'retained.txt'); f.commit('remove retained source');
    const parent = f.git('rev-parse', 'HEAD');
    f.git('update-index', '--add', '--cacheinfo', `160000,${parent},nested`);
    f.commit('nested source');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/nested repositories/);
  });

  it('rejects a symlink or gitlink that existed only in intermediate history', () => {
    const f = fixture();
    const blob = f.git('hash-object', '-w', 'readme.txt');
    f.git('update-index', '--add', '--cacheinfo', `120000,${blob},intermediate-link`);
    f.commit('intermediate special entry');
    f.git('rm', 'intermediate-link'); f.commit('remove intermediate special entry');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/accepted history.*symlinks or nested repositories/);
  });

  it('rejects credential-like content committed and removed in intermediate history', () => {
    const f = fixture();
    const sample = 'AK' + 'IA' + 'Z'.repeat(16);
    writeFileSync(join(f.root, 'temporary.txt'), sample);
    f.git('add', 'temporary.txt'); f.commit('temporary credential');
    f.git('rm', 'temporary.txt'); f.commit('remove temporary credential');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/Accepted history.*credential-like/);
  });

  it('rejects a special entry introduced and resolved through merge history', () => {
    const f = fixture();
    const main = f.git('branch', '--show-current');
    f.git('checkout', '-b', 'special-branch');
    const blob = f.git('hash-object', '-w', 'readme.txt');
    f.git('update-index', '--add', '--cacheinfo', `120000,${blob},merge-link`);
    f.commit('special entry branch');
    f.git('checkout', main);
    f.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'allow empty merge');
    f.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'merge', '--no-ff', 'special-branch', '-m', 'merge special entry');
    f.git('rm', 'merge-link');
    f.commit('remove merged special entry');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/accepted history.*symlinks or nested repositories/);
  });

  it('refuses newly introduced credential-like strings without echoing them', () => {
    const f = fixture();
    const sample = 'AK' + 'IA' + 'X'.repeat(16);
    writeFileSync(join(f.root, 'readme.txt'), sample);
    f.git('add', 'readme.txt'); f.commit('credential fixture');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/credential-like/);
    try { prepareExecutionAssignment(f.file); } catch (error) { expect(String(error)).not.toContain(sample); }
  });

  it('exposes review and verification only through the CLI', () => {
    const f = fixture();
    const cli = (...args: string[]) => spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'prepare-assignment', ...args], { encoding: 'utf8' });
    const before = f.git('status', '--porcelain=v1', '--untracked-files=no');
    const review = cli(f.file);
    expect(review.status).toBe(0);
    const prepared = JSON.parse(review.stdout) as { sha256: string };
    const verified = cli(f.file, '--verify', prepared.sha256);
    expect(verified.status).toBe(0);
    expect(verified.stdout).toContain('does not enable execution');
    expect(cli(f.file, '--execute').status).toBe(2);
    f.input.constraints = ['Changed constraint']; f.save();
    expect(cli(f.file, '--verify', prepared.sha256).status).toBe(1);
    expect(f.git('status', '--porcelain=v1', '--untracked-files=no')).toBe(before);
  });

  it('rejects R4 and non-ancestor source commits', () => {
    const f = fixture();
    f.input.risk = 'R4';
    f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/R3 assignments only/);
    f.input.risk = 'R3';
    f.git('checkout', '--orphan', 'unrelated');
    f.git('rm', '-rf', '.');
    writeFileSync(join(f.root, 'other.txt'), 'other\n');
    f.git('add', 'other.txt'); f.commit('unrelated');
    f.input.source.commit = f.git('rev-parse', 'HEAD'); f.save();
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/ancestor/);
  });

  it('rejects shallow repositories before incomplete history can be accepted', () => {
    const f = fixture();
    const clone = join(mkdtempSync(join(tmpdir(), 'cc-intake-shallow-')), 'repository');
    temporary.push(join(clone, '..'));
    execFileSync('git', ['clone', '--depth', '1', `file://${f.root.replaceAll('\\', '/')}`, clone]);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: clone, encoding: 'utf8' }).trim();
    const head = git('rev-parse', 'HEAD');
    const manifestCopy = join(clone, 'manifest-copy.json');
    writeFileSync(manifestCopy, readFileSync(f.manifest));
    const input = { ...f.input, provenance: { manifest: manifestCopy }, source: { repository: clone, base: head, commit: head } };
    const assignment = join(clone, 'assignment.json');
    writeFileSync(assignment, JSON.stringify(input));
    expect(() => prepareExecutionAssignment(assignment)).toThrow(/history is shallow/);
  });

  it('rejects partial/promisor repositories before lazy fetch can complete history', () => {
    const f = fixture();
    f.git('config', 'remote.origin.promisor', 'true');
    expect(() => prepareExecutionAssignment(f.file)).toThrow(/partial.*promisor/);
  });
});
