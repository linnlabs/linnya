import type {
  SemanticRecord,
  SemanticRecordChange,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import { TaskFailure, type TaskBindings } from './resolveTaskBindings';
type Category = NonNullable<SemanticSelectOption['category']>;
/**
 * 对话里的执行线：主 Agent 的各次根运行（用户每发一条消息起一次）算同一条线 `main`，
 * 每个子运行各是一条线（取子运行 ID）。外部终端的命令由对话里的根运行执行，也算 `main`。
 * 领取仍归对话（宿主只认对话），执行线只用来防同一对话里并行的子 Agent 互相交付或放弃。
 */
export const mainLine = 'main';
export function executionLine(identity: { kind: string; runId: string | null }) {
  return identity.kind === 'subrun' && identity.runId ? identity.runId : mainLine;
}
export type TaskCaller =
  | { kind: 'user' }
  | {
      kind: 'agent' | 'external';
      conversationId: string;
      agentId?: string | null;
      line: string;
    };
export function optionFor(bindings: TaskBindings, category: Category) {
  const option = bindings.status.options?.find(o => o.category === category);
  if (!option)
    throw new TaskFailure('missing_status_option', `状态列缺少 ${category} 类别的选项。`);
  return option.id;
}
/**
 * 回到待办（释放、放回待办、退回）时用的选项：同一类别可以有几个选项（例如“待分诊”“可开工”），
 * 一律退到第一个会把分诊结果冲掉，所以回到领取前的那个选项。领取前的选项已删除或改到别的类别时，
 * 才取待办类别的第一个选项。
 */
export function todoOptionToRestore(bindings: TaskBindings, claimedFrom: string | null) {
  if (claimedFrom !== null && bindings.status.options?.some(o => o.id === claimedFrom && o.category === 'todo'))
    return claimedFrom;
  return optionFor(bindings, 'todo');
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
export function isHumanAction(action: string) {
  return action === 'reclaim' || action === 'cancel' || action === 'approve' || action === 'return';
}
/** 进行中、仍由调用方所在对话领取；否则说明领取已经结束或不属于这个对话。 */
function requireConversationClaim(bindings: TaskBindings, row: SemanticRecord, caller: TaskCaller) {
  if (categoryOf(bindings, row) !== 'doing' || !row.claimedByConversationId)
    throw new TaskFailure(
      'claim_revoked',
      '任务已被人改为其他状态（放回待办、取消或其他），你的领取已结束。'
    );
  if (caller.kind === 'user' || row.claimedByConversationId !== caller.conversationId)
    throw new TaskFailure('not_claimant', '需要领取这条任务的对话。');
  return caller;
}
/**
 * 主 Agent 显式接手同一对话里子 Agent 领取的任务。子 Agent 中途结束、卡住或做偏时，
 * 主 Agent 不能直接替它交付，必须先接手，让“谁在做”有一条明确的交接记录。
 */
export function requireTakeover(
  bindings: TaskBindings,
  row: SemanticRecord,
  caller: TaskCaller,
  holderLine: string
) {
  const agent = requireConversationClaim(bindings, row, caller);
  if (agent.line !== mainLine)
    throw new TaskFailure(
      'main_agent_required',
      '只有对话里的主 Agent 能接手子 Agent 领取的任务。'
    );
  if (holderLine === mainLine)
    throw new TaskFailure('not_held_by_subagent', '这条任务已由主 Agent 持有，可直接交付或放弃。');
  return agent;
}
export function transition(
  action: 'claim' | 'release' | 'submit' | 'approve' | 'return' | 'reclaim' | 'cancel',
  bindings: TaskBindings,
  row: SemanticRecord,
  caller: TaskCaller,
  /** 当前领取所在的执行线；交付和放弃只认这条线。 */
  holderLine: string,
  /** 最近一次领取前的状态选项，回到待办时用；没有领取记录时为 null。 */
  claimedFrom: string | null
) {
  const category = categoryOf(bindings, row);
  if (action === 'claim') return optionFor(bindings, 'doing');
  if (action === 'submit' || action === 'release') {
    const agent = requireConversationClaim(bindings, row, caller);
    if (holderLine !== agent.line)
      throw new TaskFailure(
        'not_claimant',
        agent.line === mainLine
          ? '这条任务由本对话里的子 Agent 领取，只有它能交付或放弃；要接着做，先用 task takeover 接手。'
          : '这条任务不是你这个子 Agent 领取的（由主 Agent 或其他子 Agent 持有），只有持有者能交付或放弃。'
      );
    return action === 'submit'
      ? optionFor(bindings, 'review')
      : todoOptionToRestore(bindings, claimedFrom);
  }
  if (caller.kind !== 'user')
    throw new TaskFailure(
      'user_interface_required',
      '放回待办、取消、通过和退回需要宿主确认的人类操作。'
    );
  if (action === 'reclaim' || action === 'cancel') {
    if (category !== 'doing')
      throw new TaskFailure('not_in_progress', '只有进行中的任务可以放回待办或取消。');
    return action === 'reclaim'
      ? todoOptionToRestore(bindings, claimedFrom)
      : optionFor(bindings, 'canceled');
  }
  if (row.claimedByConversationId)
    throw new TaskFailure('already_claimed', '请先由领取对话交付，仍被领取的行不能审核。');
  if (category !== 'review')
    throw new TaskFailure('not_in_review', '只有待审核的任务可以通过或退回。');
  return action === 'approve'
    ? optionFor(bindings, 'done')
    : todoOptionToRestore(bindings, claimedFrom);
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
  // 新建时空格就是没填（CSV 导入的空格解成 null）：不算替人定到期、优先级，状态照样取待办默认值。
  const provided = (id: string) =>
    Object.prototype.hasOwnProperty.call(change.cells, id) &&
    !(change.kind === 'create' && change.cells[id]?.value === null);
  for (const col of [bindings.roles.due, bindings.roles.priority])
    if (col && provided(col.columnId))
      throw new TaskFailure(
        'human_field',
        `列「${col.label ?? col.columnId}」是任务的到期或优先级，由人设置；Agent 写入时不能填这一列，新建时可以留空。`,
        col.columnId
      );
  const status = bindings.status.columnId;
  if (change.kind === 'set') {
    if (Object.prototype.hasOwnProperty.call(change.cells, status))
      throw new TaskFailure('task_action_required', '状态变更请使用任务命令。', status);
    return change;
  }
  const value = provided(status) ? change.cells[status]?.value : undefined;
  if (
    value !== undefined &&
    !bindings.status.options?.some(o => o.id === value && o.category === 'todo')
  )
    throw new TaskFailure(
      'not_todo',
      `列「${bindings.status.label ?? status}」是任务状态，Agent 登记时只能选待办类别的选项。`,
      status
    );
  return {
    ...change,
    cells: { ...change.cells, [status]: { value: value ?? optionFor(bindings, 'todo') } },
  };
}
