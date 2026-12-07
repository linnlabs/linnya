import type {
  SemanticRecord,
  SemanticRecordChange,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import { TaskFailure, type TaskBindings } from './resolveTaskBindings';
type Category = NonNullable<SemanticSelectOption['category']>;
export type TaskCaller =
  | { kind: 'user' }
  | { kind: 'agent' | 'external'; conversationId: string; agentId?: string | null };
export function optionFor(bindings: TaskBindings, category: Category) {
  const option = bindings.status.options?.find(o => o.category === category);
  if (!option)
    throw new TaskFailure('missing_status_option', `状态列缺少 ${category} 类别的选项。`);
  return option.id;
}
export function categoryOf(bindings: TaskBindings, row: SemanticRecord) {
  return bindings.status.options?.find(o => o.id === row.values[bindings.status.columnId])
    ?.category;
}
export function fieldValue(row: SemanticRecord, col?: { columnId: string }) {
  return col ? row.values[col.columnId] : undefined;
}
export function assignedTo(value: SemanticRecordValue | undefined) {
  return typeof value === 'object' && 'kind' in value && value.kind === 'actor'
    ? value.actor
    : null;
}
export function waitingForUser(
  category: string | null | undefined,
  assignee: ReturnType<typeof assignedTo>,
  reviewAction: string | undefined
) {
  return (
    category === 'review' ||
    (category === 'todo' && assignee?.kind === 'user' && reviewAction === 'return')
  );
}
export function candidateProblem(bindings: TaskBindings, row: SemanticRecord, caller: TaskCaller) {
  if (row.claimedByConversationId) return new TaskFailure('already_claimed', '任务已被领取。');
  if (categoryOf(bindings, row) !== 'todo')
    return new TaskFailure('not_todo', '任务当前不在待办类别。');
  const assigned = assignedTo(fieldValue(row, bindings.roles.assignee));
  // 具名指派按宿主登记的 Agent 匹配，领取后的所有权仍归发起对话。
  if (
    assigned &&
    (assigned.kind !== caller.kind ||
      (assigned.kind === 'agent' && (caller.kind !== 'agent' || assigned.id !== caller.agentId)))
  )
    return new TaskFailure('assignee_mismatch', '当前执行者身份与指派不符或无法核实。');
  return null;
}
export const reclaimUnavailable = '宿主目前只允许领取对话释放任务，用户暂时不能收回他人的领取。';
export function isHumanAction(action: string) {
  return action === 'reclaim' || action === 'approve' || action === 'return';
}
export function transition(
  action: 'claim' | 'release' | 'submit' | 'approve' | 'return' | 'reclaim',
  bindings: TaskBindings,
  row: SemanticRecord,
  caller: TaskCaller
) {
  const category = categoryOf(bindings, row);
  if (action === 'claim') return optionFor(bindings, 'doing');
  if (action === 'submit' || action === 'release') {
    if (category !== 'doing' || !row.claimedByConversationId)
      throw new TaskFailure('claim_revoked', '任务已被收回或已离开进行中。');
    if (caller.kind === 'user' || row.claimedByConversationId !== caller.conversationId)
      throw new TaskFailure('not_claimant', '需要领取这条任务的对话。');
    return optionFor(bindings, action === 'submit' ? 'review' : 'todo');
  }
  if (caller.kind !== 'user')
    throw new TaskFailure('user_interface_required', '收回、通过和退回需要宿主确认的人类操作。');
  if (action === 'reclaim') {
    if (category !== 'doing')
      throw new TaskFailure('not_in_progress', '只有进行中的任务可以收回。');
    if (row.claimedByConversationId)
      throw new TaskFailure('reclaim_unavailable', reclaimUnavailable);
    return optionFor(bindings, 'todo');
  }
  if (row.claimedByConversationId)
    throw new TaskFailure('already_claimed', '请先由领取对话交付，仍被领取的行不能审核。');
  if (category !== 'review')
    throw new TaskFailure('not_in_review', '只有待审核的任务可以通过或退回。');
  return optionFor(bindings, action === 'approve' ? 'done' : 'todo');
}

/** 普通格子与批量命令也受同一状态约定约束，否则可以跳过审核或替其他对话写回。 */
export function guardAgentWrite(
  change: SemanticRecordChange,
  bindings: TaskBindings,
  current: SemanticRecord | null,
  conversationId: string | undefined
): SemanticRecordChange {
  if (current?.claimedByConversationId && current.claimedByConversationId !== conversationId)
    throw new TaskFailure('already_claimed', '任务已由其他对话领取。');
  if (change.kind !== 'create' && change.kind !== 'set') return change;
  for (const col of [bindings.roles.due, bindings.roles.priority])
    if (col && Object.prototype.hasOwnProperty.call(change.cells, col.columnId))
      throw new TaskFailure('human_field', '到期和优先级由人设置。');
  const status = bindings.status.columnId;
  if (change.kind === 'set') {
    if (Object.prototype.hasOwnProperty.call(change.cells, status))
      throw new TaskFailure('task_action_required', '状态变更请使用任务命令。');
    return change;
  }
  const value = change.cells[status]?.value;
  if (
    value !== undefined &&
    !bindings.status.options?.some(o => o.id === value && o.category === 'todo')
  )
    throw new TaskFailure('not_todo', '登记必须选择待办类别。');
  return {
    ...change,
    cells: { ...change.cells, [status]: { value: value ?? optionFor(bindings, 'todo') } },
  };
}
