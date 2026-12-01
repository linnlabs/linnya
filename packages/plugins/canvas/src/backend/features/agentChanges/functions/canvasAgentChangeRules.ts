import {
  CANVAS_AGENT_APPROVAL_CARD_THRESHOLD,
  CANVAS_AGENT_APPROVAL_MOVE_RATIO,
} from '../definitions/canvasAgentChanges';
import { CANVAS_AGENT_WRITING_IDLE_MS } from '../definitions/canvasAgentChanges';
import type {
  CanvasAgentGroup,
  CanvasElementId,
  CanvasPendingApproval,
  CanvasAgentCardChange,
} from '../../../../shared';
import type { CanvasCommitPlan, CanvasCommitState } from '../../canvasCommit';
import type { CanvasHistoryEntry } from '../../../shared/history';
import type { CanvasAgentGroupRecord } from '../definitions/canvasAgentChanges';

export function markCanvasGroupElementsReviewed(
  group: CanvasAgentGroupRecord,
  elementIds: ReadonlySet<CanvasElementId>
): CanvasAgentGroupRecord | null {
  const reviewed = new Set(group.reviewedElementIds);
  for (const change of group.entry.changes) if (elementIds.has(change.id)) reviewed.add(change.id);
  return reviewed.size === group.reviewedElementIds.length
    ? null
    : { ...group, reviewedElementIds: [...reviewed] };
}

/** 只看实际成功删除/移动，拆成多个小批次也不能绕过删除累计门槛。 */
export function evaluateCanvasApproval(
  before: CanvasCommitState,
  plan: CanvasCommitPlan,
  group: CanvasAgentGroupRecord | null
) {
  const deletedUser = plan.changes.flatMap(change =>
    change.before &&
    !change.after &&
    change.before.type !== 'edge' &&
    change.before.createdBy.kind === 'user'
      ? [change.id]
      : []
  );
  const deletedUserCardCount = new Set([...(group?.deletedUserCardIds ?? []), ...deletedUser]).size;
  const userCards = before.elements.filter(
    row => row.element.type !== 'edge' && row.element.createdBy.kind === 'user'
  );
  const moved = new Set(
    plan.changes.flatMap(change =>
      change.before &&
      change.after &&
      change.before.type !== 'edge' &&
      change.after.type !== 'edge' &&
      change.before.createdBy.kind === 'user' &&
      (change.before.x !== change.after.x || change.before.y !== change.after.y)
        ? [change.id]
        : []
    )
  );
  const reason: CanvasPendingApproval['reason'] | null =
    deletedUser.length && deletedUserCardCount >= CANVAS_AGENT_APPROVAL_CARD_THRESHOLD
      ? 'delete_threshold'
      : moved.size >= CANVAS_AGENT_APPROVAL_CARD_THRESHOLD &&
          moved.size >= userCards.length * CANVAS_AGENT_APPROVAL_MOVE_RATIO
        ? 'arrange_threshold'
        : null;
  return { reason, deletedUserCardCount, movedUserCardCount: moved.size };
}

/** 一张卡可在组内多次变化，角标只表达组前后可见差异。 */
function classifyCardChanges(
  records: CanvasHistoryEntry['changes']
): 'added' | 'updated' | 'deleted' | null {
  const first = records[0];
  const last = records[records.length - 1];
  if (
    !first ||
    !last ||
    (!first.before && !last.after) ||
    (first.before ?? last.after)?.type === 'edge'
  )
    return null;
  if (!first.before && last.after) return 'added';
  if (first.before && !last.after) return 'deleted';
  // 分区随成员长大或被排布收紧只是版面变化，宽高与位置同属布局字段。
  const layout =
    (first.before ?? last.after)?.type === 'section'
      ? ['x', 'y', 'width', 'height', 'order', 'parentId']
      : ['x', 'y', 'order', 'parentId'];
  return records.some(record => record.fields.some(field => !layout.includes(field)))
    ? 'updated'
    : null;
}
export function projectCanvasAgentGroup(
  group: CanvasAgentGroupRecord,
  pendingApproval: CanvasPendingApproval | null,
  now: number,
  visibleAfterSequence?: number
): CanvasAgentGroup {
  const byId = new Map<CanvasElementId, CanvasHistoryEntry['changes']>();
  for (const change of group.entry.changes)
    byId.set(change.id, [...(byId.get(change.id) ?? []), change]);
  const added: CanvasElementId[] = [];
  const updated: CanvasElementId[] = [];
  const deleted: CanvasElementId[] = [];
  const changes: CanvasAgentCardChange[] = [];
  for (const [id, records] of byId) {
    const kind = classifyCardChanges(records);
    if (kind)
      changes.push({ id, kind, fields: [...new Set(records.flatMap(record => record.fields))] });
    if (kind === 'added') added.push(id);
    else if (kind === 'deleted') deleted.push(id);
    else if (kind === 'updated') updated.push(id);
  }
  const deletedCards = [...byId.values()].flatMap(records => {
    const last = records[records.length - 1];
    return classifyCardChanges(records) === 'deleted' && last?.before && last.before.type !== 'edge'
      ? [last.before]
      : [];
  });
  return {
    id: group.id,
    documentId: group.documentId,
    conversationId: group.conversationId,
    executor: group.executor ?? null,
    runIds: group.runIds,
    reviewedElementIds: group.reviewedElementIds,
    createdAt: group.createdAt,
    lastWriteAt: group.lastWriteAt,
    writing:
      group.entry.changes.length > 0 && now - group.lastWriteAt < CANVAS_AGENT_WRITING_IDLE_MS,
    added,
    updated,
    deleted,
    changes,
    outcomes: group.outcomes,
    deletedCards,
    visibleDeletedCards:
      visibleAfterSequence === undefined
        ? []
        : deletedCards.filter(
            card => (group.deletedAtSequence[card.id] ?? 0) > visibleAfterSequence
          ),
    pendingApproval,
  };
}
export function selectCanvasGroupWithdrawal(
  entry: CanvasHistoryEntry,
  elementIds: readonly CanvasElementId[] | undefined
): { selected: CanvasHistoryEntry; remaining: CanvasHistoryEntry } {
  if (!elementIds) return { selected: entry, remaining: { changes: [], groupId: null } };
  const ids = new Set(elementIds);
  // 逐张撤回也带上本组与该卡相关的线；其他来源的线仍由撤回规则保留。
  for (const change of entry.changes)
    for (const element of [change.before, change.after])
      if (
        element?.type === 'edge' &&
        [element.from, element.to].some(
          endpoint => endpoint.kind === 'card' && ids.has(endpoint.cardId)
        )
      )
        ids.add(change.id);
  return {
    selected: { ...entry, changes: entry.changes.filter(change => ids.has(change.id)) },
    remaining: { ...entry, changes: entry.changes.filter(change => !ids.has(change.id)) },
  };
}

export function canvasDeletionReservations(
  groups: readonly CanvasAgentGroupRecord[],
  state: CanvasCommitState,
  visibleAfterSequence: number | undefined
) {
  if (visibleAfterSequence === undefined) return [];
  return groups.flatMap(group =>
    projectCanvasAgentGroup(group, null, 0, visibleAfterSequence).visibleDeletedCards.filter(
      card => {
        const deletion = [...group.entry.changes]
          .reverse()
          .find(change => change.id === card.id && !change.after);
        return deletion && state.deletedOrigins[card.id]?.origin === deletion.deletionOrigin;
      }
    )
  );
}
