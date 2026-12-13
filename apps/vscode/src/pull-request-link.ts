/**
 * The draft pull request a run opened, from the `pull_request.created` event `ccon pr --create` appends to
 * the run's journal. Navigation only: a recorded link never says the pull request is open, merged or green.
 */
export interface RecordedPullRequest { url: string; checksUrl: string; number: number; repository: string; head?: string; at: string }

/** Only github.com pull request URLs, exactly as `pullRequestUrl` in the runtime normalizes them. */
const PULL_REQUEST_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]{0,9})$/;
/** A GitHub owner or repository name; never `.` or `..`, which a browser would resolve to another path. */
const segment = (name: string) => /^[A-Za-z0-9_.-]{1,100}$/.test(name) && !/^\.+$/.test(name);

/** The newest valid `pull_request.created` event for this run, or undefined. Malformed or foreign events are ignored. */
export function recordedPullRequest(journal: string, runId: string): RecordedPullRequest | undefined {
  const lines = journal.split('\n');
  lines.pop();
  // The journal is already bounded (1 MiB) by its reader; every line is searched, so later events never hide the record.
  for (const line of lines.reverse()) {
    try {
      const event = JSON.parse(line) as { runId?: unknown; type?: unknown; at?: unknown; message?: unknown; data?: { repository?: unknown; head?: unknown } };
      if (event.runId !== runId || event.type !== 'pull_request.created' || typeof event.at !== 'string' || !Number.isFinite(Date.parse(event.at)) || typeof event.message !== 'string') continue;
      const match = PULL_REQUEST_URL.exec(event.message);
      if (!match || !segment(match[1]!) || !segment(match[2]!)) continue;
      const repository = `${match[1]}/${match[2]}`.toLowerCase();
      // The event's own repository must name the same pull request repository the URL does.
      const recorded = typeof event.data?.repository === 'string' ? event.data.repository.toLowerCase().replace(/^github\.com\//, '') : undefined;
      if (recorded !== repository) continue;
      const head = typeof event.data?.head === 'string' && /^[a-f0-9]{40}$/.test(event.data.head) ? event.data.head : undefined;
      // The link is rebuilt from the checked parts, never passed on as recorded.
      const url = `https://github.com/${match[1]}/${match[2]}/pull/${Number(match[3])}`;
      return { url, checksUrl: `${url}/checks`, number: Number(match[3]), repository, ...(head ? { head } : {}), at: event.at };
    } catch { /* a malformed journal line establishes nothing */ }
  }
  return undefined;
}

/** True only when the selected repository's GitHub `origin` is the pull request's repository. */
export function pullRequestInOrigin(pullRequest: RecordedPullRequest, origin: string | undefined): boolean {
  return typeof origin === 'string' && origin.toLowerCase() === pullRequest.repository;
}
