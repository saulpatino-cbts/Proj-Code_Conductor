/** Track only extension-launched tasks by their stable task-definition ID. */
export type TaskOutcome = 'running' | 'succeeded' | 'failed' | 'cancelled';
const SEVERITY: Record<Exclude<TaskOutcome, 'running'>, number> = { succeeded: 0, cancelled: 1, failed: 2 };
export class TaskLifecycle {
  private readonly active = new Map<string, string>();
  /** The worst outcome of tasks that ended while another task for the same repository was still running. */
  private readonly settled = new Map<string, Exclude<TaskOutcome, 'running'>>();
  constructor(private readonly changed: (root: string, outcome: TaskOutcome) => void) {}
  start(taskId: string, root: string): void {
    this.active.set(taskId, root);
    this.changed(root, 'running');
  }
  end(taskId: string, exitCode: number | undefined): void {
    const root = this.active.get(taskId);
    if (root === undefined) return;
    this.active.delete(taskId);
    const finished: Exclude<TaskOutcome, 'running'> = exitCode === undefined ? 'cancelled' : exitCode === 0 ? 'succeeded' : 'failed';
    const earlier = this.settled.get(root);
    // A failure must not be hidden by a later success: report the worst outcome of the batch.
    const worst = earlier !== undefined && SEVERITY[earlier] > SEVERITY[finished] ? earlier : finished;
    if ([...this.active.values()].includes(root)) { this.settled.set(root, worst); this.changed(root, 'running'); return; }
    this.settled.delete(root);
    this.changed(root, worst);
  }
}
