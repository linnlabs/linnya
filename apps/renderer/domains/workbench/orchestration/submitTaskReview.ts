import type { WorkbenchNeed } from '@app/schemas/workbench';
import { errorToString } from '@linnya/foundation';
import { isWorkbenchConflictError, reviewWorkbenchTask } from '../adapters/workbenchClient';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import { refreshWorkbench } from './refreshWorkbench';

type ReviewTaskNeed = Extract<WorkbenchNeed, { kind: 'task' }>;

export type TaskReviewOutcome =
  | { readonly outcome: 'ok' }
  | { readonly outcome: 'conflict' }
  | { readonly outcome: 'error'; readonly reason: string };

let fallbackCounter = 0;

function createRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  fallbackCounter += 1;
  return `review-${Date.now()}-${fallbackCounter}`;
}

/**
 * 就地通过任务：每次新提交生成 request_id，失败后重试沿用同一 request_id，409 冲突时清除并重读汇总。
 */
export async function approveWorkbenchTask(
  needKey: string,
  projectId: string,
  need: ReviewTaskNeed,
): Promise<TaskReviewOutcome> {
  const view = useWorkbenchViewStore();
  const existing = view.readTaskApproveRequest(needKey);
  const requestId = existing && existing.revision === need.revision
    ? existing.requestId
    : createRequestId();
  view.writeTaskApproveRequest(needKey, { revision: need.revision, requestId });

  try {
    await reviewWorkbenchTask({
      action: 'approve',
      project_id: projectId,
      document_node_id: need.document_node_id,
      record_id: need.record_id,
      revision: need.revision,
      request_id: requestId,
    });
    view.clearTaskDrafts(needKey);
    return { outcome: 'ok' };
  } catch (error: unknown) {
    if (isWorkbenchConflictError(error)) {
      view.writeTaskApproveRequest(needKey, null);
      await refreshWorkbench();
      return { outcome: 'conflict' };
    }
    return { outcome: 'error', reason: errorToString(error) };
  }
}

/**
 * 就地退回任务：说明必填；失败时保留说明与 request_id，重试沿用；409 冲突时重读并保留已写说明。
 */
export async function returnWorkbenchTask(
  needKey: string,
  projectId: string,
  need: ReviewTaskNeed,
  note: string,
): Promise<TaskReviewOutcome> {
  const trimmed = note.trim();
  const view = useWorkbenchViewStore();
  const draft = view.readTaskReturnDraft(needKey);
  const reuse = draft.pendingRequest !== null
    && draft.pendingRequest.revision === need.revision
    && draft.pendingRequest.note === trimmed;
  const requestId = reuse ? draft.pendingRequest.requestId : createRequestId();

  view.writeTaskReturnDraft(needKey, {
    open: true,
    note,
    pendingRequest: { revision: need.revision, note: trimmed, requestId },
  });

  try {
    await reviewWorkbenchTask({
      action: 'return',
      project_id: projectId,
      document_node_id: need.document_node_id,
      record_id: need.record_id,
      revision: need.revision,
      request_id: requestId,
      note: trimmed,
    });
    view.clearTaskDrafts(needKey);
    return { outcome: 'ok' };
  } catch (error: unknown) {
    if (isWorkbenchConflictError(error)) {
      view.writeTaskReturnDraft(needKey, {
        open: true,
        note,
        pendingRequest: null,
      });
      await refreshWorkbench();
      return { outcome: 'conflict' };
    }
    return { outcome: 'error', reason: errorToString(error) };
  }
}
