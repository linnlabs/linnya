import type { BaseGridTaskHandler } from '../../../../shared/definitions/tasks';
import { isDeepStrictEqual } from 'node:util';
import type {
  SemanticRecord,
  SemanticRecordChange,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import { TaskFailure, type TaskBindings } from './resolveTaskBindings';
import type { BaseColumnRole } from '../../../../shared/definitions/taskColumns';
import { unclaimableOptionIds } from '../../../../shared/features/agentAccess/columnAccess';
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
      /** 外部执行者自报的名称只用于留言署名，不能据此判断领取权。 */
      executorName?: string;
      line: string;
    };
export function optionFor(bindings: TaskBindings, category: Category) {
  const option = bindings.status.options?.find(o => o.category === category);
  if (!option)
    throw new TaskFailure('missing_status_option', `状态列缺少 ${category} 类别的选项。`);
  return option.id;
}
/**
 * 人新建任务（复制行、从关联列新建）和回到待办时默认落到的选项：待办类别里第一个可领取的选项。
 * 待分诊也存成待办类别，直接取第一个会让任务刚建好就等人分诊；待办里没有可领取选项时再取第一个待办选项。
 */
export function claimableTodoOption(bindings: TaskBindings) {
  const unclaimable = unclaimableOptionIds(bindings.status);
  return (
    bindings.status.options?.find(o => o.category === 'todo' && !unclaimable.has(o.id))?.id ??
    optionFor(bindings, 'todo')
  );
}
/**
 * 回到待办（释放、放回待办、退回）时用的选项：同一类别可以有几个选项（例如“待分诊”“可开工”），
 * 一律退到第一个会把分诊结果冲掉，所以回到领取前的那个选项。领取前的选项已删除或改到别的类别时，
 * 才取第一个可领取的待办选项，没有可领取选项时取待办类别的第一个选项。
 */
export function todoOptionToRestore(bindings: TaskBindings, claimedFrom: string | null) {
  if (
    claimedFrom !== null &&
    bindings.status.options?.some(o => o.id === claimedFrom && o.category === 'todo')
  )
    return claimedFrom;
  return claimableTodoOption(bindings);
}
export function categoryOf(bindings: TaskBindings, row: Pick<SemanticRecord, 'values'>) {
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
/**
 * 等人处理的任务：待审核，以及退回给人的待办。
 * 进行中却没有执行者的行不算：该去核对进度、重新领取的是 Agent，列给用户他也无事可做。
 * 这种行只在项目管理页标出（见 strandedKind）。
 */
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
/**
 * 手动改格和外部同步只更新状态。项目窗口、待处理列表与写入回执按相同的领取、交付事实标记行。
 * 负责人是用户时由用户自己执行，不经过领取和交付，两种标记都不适用。
 * 负责人是外部执行者时，它可以在自己的环境里做，不来领取，所以进行中算有人在做；
 * 负责人是 Linnya Agent 时，没有领取就是没有在做。
 */
export function strandedKind(
  category: string | null | undefined,
  claimed: boolean,
  delivered: boolean,
  assignee: ReturnType<typeof assignedTo>
): 'unclaimed' | 'undelivered' | null {
  if (assignee?.kind === 'user') return null;
  if (category === 'doing' && !claimed && assignee?.kind !== 'external') return 'unclaimed';
  if (category === 'review' && !delivered) return 'undelivered';
  return null;
}
const unclaimedDoing =
  '任务处于进行中，但无人领取。请先核对外部进度。如需在本表执行，请将任务移回待办，再由符合指派的对话领取。';
export function candidateProblem(
  bindings: TaskBindings,
  row: SemanticRecord,
  caller: TaskCaller,
  describe: (owner: string) => string
) {
  if (row.claimedByConversationId)
    return new TaskFailure('already_claimed', describe(row.claimedByConversationId));
  if (categoryOf(bindings, row) === 'doing') return new TaskFailure('not_todo', unclaimedDoing);
  if (categoryOf(bindings, row) !== 'todo')
    return new TaskFailure('not_todo', '任务当前不在待办类别。');
  const option = row.values[bindings.status.columnId];
  if (typeof option === 'string' && unclaimableOptionIds(bindings.status).has(option))
    return new TaskFailure(
      'not_claimable',
      `当前状态“${bindings.status.options?.find(o => o.id === option)?.name ?? option}”属于待分诊类别，完成分诊后才能领取。`
    );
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
  return action === 'reclaim' || action === 'cancel' || action === 'approve';
}
/** 进行中、仍由调用方所在对话领取；否则说明领取已经结束或不属于这个对话。 */
function requireConversationClaim(bindings: TaskBindings, row: SemanticRecord, caller: TaskCaller) {
  if (categoryOf(bindings, row) !== 'doing' || !row.claimedByConversationId)
    throw new TaskFailure('claim_revoked', '当前对话已无有效领取，请停止写回并告知用户。');
  if (caller.kind === 'user' || row.claimedByConversationId !== caller.conversationId)
    throw new TaskFailure('not_claimant', '仅领取此任务的对话可执行此操作。');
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
      '仅当前对话的主 Agent 可接手子 Agent 领取的任务。'
    );
  if (holderLine === mainLine)
    throw new TaskFailure('not_held_by_subagent', '此任务已由主 Agent 持有，可直接交付或放弃。');
  return agent;
}
function requireHolderLine(holderLine: string, line: string) {
  if (holderLine !== line)
    throw new TaskFailure(
      'not_claimant',
      line === mainLine
        ? '此任务由当前对话的子 Agent 领取，仅该子 Agent 可交付或放弃。主 Agent 如需继续执行，请先使用 task takeover 接手。'
        : '此任务由主 Agent 或其他子 Agent 领取，仅领取者可交付或放弃。'
    );
}
export function transition(
  action: 'claim' | 'release' | 'submit' | 'approve' | 'return' | 'reclaim' | 'cancel',
  bindings: TaskBindings,
  row: SemanticRecord,
  caller: TaskCaller,
  /** 当前领取所在的执行线；交付和放弃只认这条线。 */
  holderLine: string,
  /** 最近一次领取前的状态选项，回到待办时用；没有领取记录时为 null。 */
  claimedFrom: string | null,
  previous: { conversation: string; action: string } | null
) {
  const category = categoryOf(bindings, row);
  if (action === 'claim') return optionFor(bindings, 'doing');
  // 当前无人领取不代表调用者曾经领过。只有最近一次领取尚未由对话主动结束时才提示原领取者停止。
  if (action === 'release' && !row.claimedByConversationId) {
    const revoked =
      caller.kind !== 'user' &&
      previous?.conversation === caller.conversationId &&
      (previous.action === 'claim' || previous.action === 'takeover');
    if (!revoked)
      throw new TaskFailure(
        'not_claimed',
        category === 'doing' ? unclaimedDoing : '此任务当前无人领取，无需释放。'
      );
    if (category === 'doing')
      throw new TaskFailure('claim_revoked', `当前领取已结束。${unclaimedDoing}`);
  }
  if (action === 'submit' || action === 'release') {
    const agent = requireConversationClaim(bindings, row, caller);
    requireHolderLine(holderLine, agent.line);
    return action === 'submit'
      ? optionFor(bindings, 'review')
      : todoOptionToRestore(bindings, claimedFrom);
  }
  if (isHumanAction(action) && caller.kind !== 'user')
    throw new TaskFailure('user_interface_required', '移回待办、取消和通过仅限用户在界面中操作。');
  if (action === 'reclaim' || action === 'cancel') {
    if (category !== 'doing')
      throw new TaskFailure('not_in_progress', '仅进行中的任务可移回待办或取消。');
    return action === 'reclaim'
      ? todoOptionToRestore(bindings, claimedFrom)
      : optionFor(bindings, 'canceled');
  }
  if (row.claimedByConversationId)
    throw new TaskFailure('already_claimed', '任务仍在执行中，请等待领取对话交付后再审核。');
  if (category !== 'review')
    throw new TaskFailure('not_in_review', '只有待审核的任务可以通过或退回。');
  return action === 'approve'
    ? optionFor(bindings, 'done')
    : todoOptionToRestore(bindings, claimedFrom);
}

/**
 * 其他对话领取后仍允许补充任务说明。为避免领取者依据过期的说明交付，
 * 交付时核对版本并提示重读。其他任务列须等待领取结束，普通列不受此限制。
 */
export const ROLES_WRITABLE_WHILE_CLAIMED_BY_OTHER: readonly BaseColumnRole[] = ['instructions'];

/** 新建时空格就是没填（CSV 导入的空格解成 null）：不算写了这一列，状态照样取默认值。 */
export function providedCell(change: SemanticRecordChange, columnId: string) {
  return (
    (change.kind === 'create' || change.kind === 'set') &&
    Object.prototype.hasOwnProperty.call(change.cells, columnId) &&
    !(change.kind === 'create' && change.cells[columnId]?.value === null)
  );
}

/**
 * 把外部台账同步进来时，每行会带上全部列，其中大多没变。别的对话领着的行、人已点过通过的行，
 * 值没变的格子不算 Agent 改动：既不能让整批失败，也不能把人写的来源换成 Agent，所以直接从这次写入里去掉。
 */
export function withoutUnchangedCells(
  change: Extract<SemanticRecordChange, { kind: 'create' | 'set' }>,
  current: SemanticRecord | null,
  columnIds?: readonly string[]
) {
  if (change.kind === 'create' || !current) return change;
  const cells = Object.fromEntries(
    Object.entries(change.cells).filter(
      ([id, cell]) =>
        (columnIds && !columnIds.includes(id)) ||
        !isDeepStrictEqual(cell?.value ?? null, current.values[id] ?? null)
    )
  );
  return { ...change, cells };
}

/**
 * Agent 登记新行、没写状态时落到的选项：待办类别里第一个“不可领取”的（例如“待分诊”），
 * 等人分诊后才会被领走；没有这种选项时取待办类别的第一个。
 */
export function registrationOption(bindings: TaskBindings) {
  const unclaimable = unclaimableOptionIds(bindings.status);
  return (
    bindings.status.options?.find(o => unclaimable.has(o.id))?.id ?? optionFor(bindings, 'todo')
  );
}

export interface AgentWritePlan {
  change: SemanticRecordChange;
  /** 没写状态时省略。未分类的选项也属于显式写入，需覆盖同批前一次的提示。 */
  status?: {
    category: SemanticSelectOption['category'];
    claimed: boolean;
    /** 写入后的负责人：本次写了就取新值，否则沿用记录原值。 */
    assignee: ReturnType<typeof assignedTo>;
  };
  release?: { conversation: string; line: string; table: string };
}

/** 预检与提交共用这个决定。直接改格不生成交付说明、审核意见或验收结论。 */
export function guardAgentWrite(
  requested: SemanticRecordChange,
  bindings: TaskBindings,
  current: SemanticRecord | null,
  conversationId: string | undefined,
  describe: (
    row: SemanticRecord,
    owner: string
  ) => { message: string; claim?: BaseGridTaskHandler },
  statusContext: {
    gated: boolean;
    onProtectedCell?: (issue: TaskFailure) => void;
    lines(row: SemanticRecord, owner: string): { holder: string; caller: string };
  }
): AgentWritePlan {
  const claimedByOther =
    !!current?.claimedByConversationId && current.claimedByConversationId !== conversationId;
  if (requested.kind !== 'create' && requested.kind !== 'set') {
    if (claimedByOther)
      throw new TaskFailure(
        'already_claimed',
        describe(current, current.claimedByConversationId).message
      );
    return { change: requested };
  }
  const status = bindings.status;
  const category = current && categoryOf(bindings, current);
  const approved = statusContext.gated && category === 'done';
  let change = withoutUnchangedCells(
    requested,
    current,
    claimedByOther
      ? Object.values(bindings.roles).map(column => column.columnId)
      : approved
        ? [status.columnId]
        : []
  );
  // 普通写入仍遇错即停。同步预检一次指出所有受保护的格，去掉它们后才能判断其余格能否写入。
  function protect(fieldId: string, code: string, message: string, claim?: BaseGridTaskHandler) {
    const issue = new TaskFailure(code, message, fieldId, claim);
    if (!statusContext.onProtectedCell) throw issue;
    statusContext.onProtectedCell(issue);
    const cells = { ...change.cells };
    delete cells[fieldId];
    change = { ...change, cells };
  }
  if (claimedByOther) {
    let description: ReturnType<typeof describe> | undefined;
    for (const [role, col] of Object.entries(bindings.roles)) {
      if (
        ROLES_WRITABLE_WHILE_CLAIMED_BY_OTHER.some(open => open === role) ||
        !providedCell(change, col.columnId)
      )
        continue;
      description ??= describe(current, current.claimedByConversationId);
      protect(
        col.columnId,
        'already_claimed',
        `${description.message}领取期间仅可补充任务说明或修改普通列。请在领取结束后修改列“${col.label ?? col.columnId}”。`,
        description.claim
      );
    }
  }
  const explicit = providedCell(change, status.columnId);
  const next = explicit
    ? status.options?.find(o => o.id === change.cells[status.columnId]?.value)
    : undefined;
  if (explicit && !next)
    throw new TaskFailure(
      'task_action_required',
      '任务状态不可清空，请选择一个状态。',
      status.columnId
    );
  // 待审核本身就要求人通过。只拦“改成已完成”不够：先改回待办、再改成已完成，就绕开了审核，
  // 所以直接改格不能离开待审核，要重做走 task return 留下原因。CSV 预检也要把这格作为受保护格，保留同一行的其他可写更新。
  const leavesReview = category === 'review' && !!next && next.category !== 'review';
  if (leavesReview || (next?.category === 'done' && statusContext.gated))
    protect(
      status.columnId,
      'approval_required',
      leavesReview
        ? '任务待审核，请等待用户通过。用户明确要求一并同意时，可用 linnya needs confirm 请用户确认；需要重做时用 task return 写明原因退回。'
        : '本表设有验收列，仅用户可将任务改为已完成。请使用 task submit 交付后等待审核。'
    );
  if (!next || !providedCell(change, status.columnId)) {
    if (change.kind === 'set') return { change };
    return {
      change: {
        ...change,
        cells: { ...change.cells, [status.columnId]: { value: registrationOption(bindings) } },
      },
    };
  }
  const assigneeColumn = bindings.roles.assignee;
  const plan: AgentWritePlan = {
    change,
    status: {
      category: next.category,
      claimed: !!current?.claimedByConversationId && next.category === 'doing',
      assignee:
        assigneeColumn && providedCell(change, assigneeColumn.columnId)
          ? assignedTo(change.cells[assigneeColumn.columnId]?.value ?? undefined)
          : assignedTo(current ? fieldValue(current, assigneeColumn) : undefined),
    },
  };
  if (current?.claimedByConversationId) {
    const conversation = current.claimedByConversationId;
    const { holder, caller } = statusContext.lines(current, conversation);
    requireHolderLine(holder, caller);
    if (next.category !== 'doing')
      plan.release = { conversation, line: caller, table: current.containerId };
  }
  return plan;
}
