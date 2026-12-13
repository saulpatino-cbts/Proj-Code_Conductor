import { describe, expect, it } from 'vitest';
import { pullRequestInOrigin, recordedPullRequest } from '../../apps/vscode/src/pull-request-link.js';

const at = '2026-12-13T10:00:00.000Z';
const line = (fields: Record<string, unknown>) => `${JSON.stringify({ at, runId: 'CC-1', type: 'pull_request.created', message: 'https://github.com/owner/repo/pull/12', data: { repository: 'github.com/owner/repo', head: 'a'.repeat(40) }, ...fields })}\n`;

describe('recorded pull request links (#140)', () => {
  it('reads the newest pull request the run recorded', () => {
    const journal = line({ message: 'https://github.com/owner/repo/pull/3' }) + line({}) + 'not json\n';
    expect(recordedPullRequest(journal, 'CC-1')).toEqual({ url: 'https://github.com/owner/repo/pull/12', checksUrl: 'https://github.com/owner/repo/pull/12/checks', number: 12, repository: 'owner/repo', head: 'a'.repeat(40), at });
  });

  it('ignores other runs, other events, non-https or decorated URLs, and a URL in another repository than the event names', () => {
    for (const fields of [{ runId: 'CC-2' }, { type: 'branch.pushed' }, { at: 'yesterday' }, { message: 'http://github.com/owner/repo/pull/12' }, { message: 'https://github.com/owner/repo/pull/12#x' }, { message: 'https://github.com/owner/repo/pull/12/files' }, { message: 'https://evil.example/owner/repo/pull/12' }, { message: 'https://github.com/attacker/repo/pull/12' }, { data: { repository: 'github.com/other/repo' } }, { data: {} }]) {
      expect(recordedPullRequest(line(fields), 'CC-1'), JSON.stringify(fields)).toBeUndefined();
    }
    // An unfinished last line establishes nothing.
    expect(recordedPullRequest(line({}).trimEnd(), 'CC-1')).toBeUndefined();
    expect(recordedPullRequest(line({ data: { repository: 'github.com/owner/repo', head: 'not-a-sha' } }), 'CC-1')?.head).toBeUndefined();
  });

  it('matches the selected repository\'s origin without regard to case, and nothing without an origin', () => {
    const pullRequest = recordedPullRequest(line({}), 'CC-1')!;
    expect(pullRequestInOrigin(pullRequest, 'owner/repo')).toBe(true);
    expect(pullRequestInOrigin(pullRequest, 'Owner/Repo')).toBe(true);
    expect(pullRequestInOrigin(pullRequest, 'someone/repo')).toBe(false);
    expect(pullRequestInOrigin(pullRequest, undefined)).toBe(false);
  });
});
