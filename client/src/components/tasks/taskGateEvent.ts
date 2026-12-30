import { ApiClientError } from '@/api/client';

export const TASK_GATE_EVENT = 'og:task-gate';
export interface TaskGateDetail { code: 'TASK_PROOF_REQUIRED' | 'TASK_REVIEWER_REQUIRED'; taskId: string; status: string }

/** Opens the "what is missing" window (TaskGate) for the two errors it can solve. False: show the error as usual. */
export function openTaskGate(err: unknown): boolean {
  if (!(err instanceof ApiClientError) || (err.code !== 'TASK_PROOF_REQUIRED' && err.code !== 'TASK_REVIEWER_REQUIRED') || !err.fields?.taskId) return false;
  window.dispatchEvent(new CustomEvent<TaskGateDetail>(TASK_GATE_EVENT, { detail: { code: err.code, taskId: err.fields.taskId, status: err.fields.status } }));
  return true;
}
