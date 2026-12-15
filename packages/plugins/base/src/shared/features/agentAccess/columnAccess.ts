import type { BaseApprovalGate, BaseColumn, BaseLayout } from '../baseDocument/layout';

type GateLayout = Pick<BaseLayout, 'approvalGate' | 'columns'>;

/**
 * 验收门的现状。布局按失效绑定的做法保留原 ID：门列被删、改成别的类型、代表通过的选项被删，
 * 都只算失效，不报错也不换成别的列或选项；人在界面上重新选一次就恢复。
 */
export type BaseApprovalGateState =
  | { readonly kind: 'active'; readonly column: BaseColumn; readonly value: string | true }
  | { readonly kind: 'lapsed'; readonly gate: BaseApprovalGate };

/** 门列能用的类型：单选记一个选项，复选框记勾上。 */
export function canBeApprovalGate(column: BaseColumn, value: string | true) {
  if (column.generation) return false;
  if (column.type === 'checkbox') return value === true;
  return (
    column.type === 'select' &&
    typeof value === 'string' &&
    !!column.options?.some(option => option.id === value)
  );
}

export function approvalGateState(layout: GateLayout): BaseApprovalGateState | null {
  const gate = layout.approvalGate;
  if (!gate) return null;
  const column = layout.columns.find(c => c.columnId === gate.columnId);
  return column && canBeApprovalGate(column, gate.value)
    ? { kind: 'active', column, value: gate.value }
    : { kind: 'lapsed', gate };
}

/** 列为什么不允许 Agent 编辑；允许时为 null。 */
export type BaseAgentLockReason = 'setting' | 'approvalGate';

/**
 * 判断收在这一处，所有 Agent 写入入口与界面共用。
 * 绑成验收门的列总是不允许 Agent 编辑：否则 Agent 能自己把门记成通过，门就没有意义；
 * 这条由门推出，不另存一份，解绑后回到这一列自己的设置。
 * AI 生成列本来就不能由 Agent 直接写，不归这里管。
 */
export function agentLockReason(layout: GateLayout, column: BaseColumn): BaseAgentLockReason | null {
  const gate = approvalGateState(layout);
  if (gate?.kind === 'active' && gate.column.columnId === column.columnId) return 'approvalGate';
  return column.agentEditable === false ? 'setting' : null;
}

export function agentLockedColumns(layout: GateLayout) {
  return layout.columns.flatMap(column => {
    const reason = agentLockReason(layout, column);
    return reason ? [{ column, reason }] : [];
  });
}

/**
 * 状态列里 Agent 领任务时跳过的选项。只有待办类别的选项能标；
 * 选项改到别的类别或被删后，标记随之失效，不影响别的选项。
 */
export function unclaimableOptionIds(status: BaseColumn): ReadonlySet<string> {
  const marked = new Set(status.unclaimableOptionIds ?? []);
  return new Set(
    (status.options ?? [])
      .filter(option => option.category === 'todo' && marked.has(option.id))
      .map(option => option.id)
  );
}

/**
 * 读结构时附带的规则摘要：Agent 先知道哪些列不能写、门是否失效，不用靠报错去试。
 * 列上的 agentEditable、unclaimableOptionIds 仍是原样存储，这里给的是生效后的结果。
 */
export function describeAgentRules(layout: GateLayout) {
  const gate = approvalGateState(layout);
  return {
    agentLockedColumns: agentLockedColumns(layout).map(({ column, reason }) => ({
      columnId: column.columnId,
      label: column.label ?? column.columnId,
      reason,
    })),
    approvalGate: gate && {
      columnId: gate.kind === 'active' ? gate.column.columnId : gate.gate.columnId,
      value: gate.kind === 'active' ? gate.value : gate.gate.value,
      lapsed: gate.kind === 'lapsed',
    },
  };
}
