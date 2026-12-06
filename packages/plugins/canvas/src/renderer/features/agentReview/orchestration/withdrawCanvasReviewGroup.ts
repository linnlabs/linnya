import type { CanvasDocumentSession } from '../../canvasDocument';
import type {
  CanvasAgentReviewState,
  CanvasReviewWithdrawalInput,
  CanvasWithdrawalSummary,
} from '../definitions/agentReview';
import { projectCanvasWithdrawalSummary } from '../functions/projectCanvasReviewOutcome';

/** 先确认撤回实际提交并追平正文，再投影此次撤回结果；重试沿用同一请求身份。 */
export async function withdrawCanvasReviewGroup(input: CanvasReviewWithdrawalInput): Promise<void> {
  const { session, port, state, documentId, groupId, elementIds } = input;
  const request = {
    documentId,
    viewId: session.viewId,
    requestId: crypto.randomUUID(),
    groupId,
    ...(elementIds !== undefined ? { elementIds: [...elementIds] } : {}),
  };
  const elements = session.state.snapshot.value?.elements ?? [];
  const group = state.groups.value.find(value => value.id === groupId);
  const result = await session.confirmMutation({
    send: () => port.withdraw(request),
    accept: result => session.synchronize(result.commit.sequence),
  });
  if (result.commit.results.some(item => item.status === 'applied'))
    session.recordUndoableCommit(result.commit.requestId);
  state.withdrawn(
    projectCanvasWithdrawalSummary(result.commit, elements, group),
    session.lastAction.value
  );
}

/** 重做撤回只反转那次撤回本身：带上它的请求编号，撤销栈顶已变时由后端拒绝，不会误撤别的操作。 */
export async function redoCanvasReviewWithdrawal(
  session: CanvasDocumentSession,
  state: CanvasAgentReviewState,
  withdrawal: CanvasWithdrawalSummary
): Promise<void> {
  const result = await session.undo('undo', { expectedActionId: withdrawal.actionId });
  state.redone(session.lastAction.value);
  if (result.commit.results.some(row => row.status === 'skipped' || row.reason !== null))
    state.withdrawn(
      {
        ...projectCanvasWithdrawalSummary(
          result.commit,
          session.state.snapshot.value?.elements ?? []
        ),
        mode: 'redo',
        canRedo: false,
      },
      session.lastAction.value
    );
}
