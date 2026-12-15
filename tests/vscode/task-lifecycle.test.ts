import { describe, expect, it } from 'vitest';
import { TaskLifecycle } from '../../apps/vscode/src/task-lifecycle.js';

describe('cockpit task lifecycle', () => {
  it('refreshes on completion, ignores foreign tasks and duplicate end events', () => {
    const events: unknown[] = [];
    const tracker = new TaskLifecycle((root, outcome) => events.push([root, outcome]));
    tracker.start('launch-1', '/repo');
    tracker.end('foreign', 0);
    tracker.end('launch-1', 0);
    tracker.end('launch-1', undefined);
    expect(events).toEqual([['/repo', 'running'], ['/repo', 'succeeded']]);
  });
  it('does not show completion while another task in the repository runs', () => {
    const outcomes: string[] = [];
    const tracker = new TaskLifecycle((_root, outcome) => outcomes.push(outcome));
    const first = 'launch-a'; const second = 'launch-b';
    tracker.start(first, '/a'); tracker.start(second, '/a');
    tracker.end(first, 0);
    expect(outcomes.at(-1)).toBe('running');
    tracker.end(second, 1);
    expect(outcomes.at(-1)).toBe('failed');
  });
  it('does not let a later success hide a failure in the same repository (#139)', () => {
    const outcomes: string[] = [];
    const tracker = new TaskLifecycle((_root, outcome) => outcomes.push(outcome));
    tracker.start('plan', '/a'); tracker.start('doctor', '/a');
    tracker.end('plan', 1);
    expect(outcomes.at(-1)).toBe('running');
    tracker.end('doctor', 0);
    expect(outcomes.at(-1)).toBe('failed');
    // The next batch starts clean.
    tracker.start('again', '/a'); tracker.end('again', 0);
    expect(outcomes.at(-1)).toBe('succeeded');
  });
  it('keeps concurrent repository outcomes distinct and never treats cancellation as success', () => {
    const events: unknown[] = [];
    const tracker = new TaskLifecycle((root, outcome) => events.push([root, outcome]));
    const first = 'launch-a'; const second = 'launch-b';
    tracker.start(first, '/a'); tracker.start(second, '/b');
    tracker.end(second, 1); tracker.end(first, undefined);
    expect(events).toEqual([['/a', 'running'], ['/b', 'running'], ['/b', 'failed'], ['/a', 'cancelled']]);
  });
  it('shows a task ended with Ctrl+C as cancelled, not succeeded or failed (#263)', () => {
    // 130 is what the task bootstrap exits with on SIGINT; 0xC000013A is Windows' STATUS_CONTROL_C_EXIT,
    // which VS Code may report as an unsigned or a signed 32-bit value.
    for (const code of [130, 0xC000013A, -1073741510]) {
      const outcomes: string[] = [];
      const tracker = new TaskLifecycle((_root, outcome) => outcomes.push(outcome));
      tracker.start('audit', '/a'); tracker.end('audit', code);
      expect(outcomes).toEqual(['running', 'cancelled']);
    }
    // Other non-zero codes stay failures, and an interrupt does not hide a failure in the same batch.
    const outcomes: string[] = [];
    const tracker = new TaskLifecycle((_root, outcome) => outcomes.push(outcome));
    tracker.start('plan', '/a'); tracker.start('audit', '/a');
    tracker.end('plan', 2); tracker.end('audit', 130);
    expect(outcomes.at(-1)).toBe('failed');
  });
});
