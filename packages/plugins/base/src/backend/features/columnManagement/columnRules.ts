import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseColumnMutation, BaseColumnChangeResult } from '../../../shared/definitions/columnOperations';
import {
  agentLockReason,
  canBeApprovalGate,
} from '../../../shared/features/agentAccess/columnAccess';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { readLayout } from '../baseDocument/content';
import { taskBindings } from '../tasks/bindings';
import { ColumnFailure } from './typePreview';

export type ColumnRuleMutation = Extract<
  BaseColumnMutation,
  { kind: 'agentAccess' | 'claimability' | 'approvalGate' }
>;
type RuleResult = {
  layout: BaseLayout;
  result: Omit<BaseColumnChangeResult, 'revision'>;
  changed: boolean;
};

/** 只在存储布局里替换这一列；未设时去掉键，和从没设过存成一样。 */
function withColumn(
  layout: BaseLayout,
  columnId: string,
  update: (column: BaseColumn) => BaseColumn
): BaseLayout {
  return {
    ...layout,
    columns: layout.columns.map(c => (c.columnId === columnId ? update(c) : c)),
  };
}

function withoutGate({ approvalGate: _removed, ...layout }: BaseLayout): BaseLayout {
  return layout;
}

/**
 * 列权限、不可领取、验收门这三项是本表的规则，和列设置存在同一份布局里，
 * 版本、撤回凭据和复制都沿用布局的做法。谁能改由调用入口决定（列权限和验收门只给界面上的人）。
 */
export function applyColumnRule(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  request: ColumnRuleMutation
): RuleResult {
  const table = request.containerId;
  const active = readLayout(db, table);
  const column = active.columns.find(c => c.columnId === request.columnId);
  if (!column) throw new ColumnFailure('field_not_available', '这张表中没有这一列。');
  const result = { columnId: column.columnId, changeId: null };
  if (request.kind === 'agentAccess') {
    if (column.generation)
      throw new ColumnFailure(
        'invalid_definition',
        'AI 生成列本来就不能由 Agent 直接写，不用设权限。'
      );
    if (request.agentEditable && agentLockReason(active, column) === 'approvalGate')
      throw new ColumnFailure(
        'invalid_definition',
        `列「${column.label ?? column.columnId}」绑定为“通过”的验收门，绑定期间不能允许 Agent 编辑；要放开先解除绑定。`
      );
    const before = column.agentEditable !== false;
    return {
      layout: withColumn(layout, column.columnId, ({ agentEditable: _old, ...c }) =>
        request.agentEditable ? c : { ...c, agentEditable: false }
      ),
      result,
      changed: before !== request.agentEditable,
    };
  }
  const bindings = taskBindings(db, projectId, table, active);
  if (request.kind === 'claimability') {
    if (bindings?.status.columnId !== column.columnId)
      throw new ColumnFailure('invalid_definition', '只有任务表的状态列能标“不可领取”。');
    const ids = [...new Set(request.unclaimableOptionIds)];
    const wrong = ids.find(
      id => !column.options?.some(option => option.id === id && option.category === 'todo')
    );
    if (wrong !== undefined)
      throw new ColumnFailure(
        'invalid_definition',
        `只有状态列里待办类别的选项能标为不可领取（${wrong} 不是）。`
      );
    const before = layout.columns.find(c => c.columnId === column.columnId)?.unclaimableOptionIds ?? [];
    return {
      layout: withColumn(layout, column.columnId, ({ unclaimableOptionIds: _old, ...c }) =>
        ids.length ? { ...c, unclaimableOptionIds: ids } : c
      ),
      result,
      changed: before.length !== ids.length || before.some((id, i) => id !== ids[i]),
    };
  }
  if (request.value === null) {
    // 解除只针对这一列：别的列是门时不动，免得旧窗口误把新绑的门解掉。
    const bound = layout.approvalGate?.columnId === column.columnId;
    return { layout: bound ? withoutGate(layout) : layout, result, changed: bound };
  }
  if (!canBeApprovalGate(column, request.value))
    throw new ColumnFailure(
      'invalid_definition',
      '验收门须是本表的单选列（选一个代表通过的选项）或复选框列（勾上代表通过）。'
    );
  if (bindings?.status.columnId === column.columnId)
    throw new ColumnFailure('invalid_definition', '状态列本身不能当验收门。');
  const gate = { columnId: column.columnId, value: request.value };
  return {
    layout: { ...layout, approvalGate: gate },
    result,
    changed:
      layout.approvalGate?.columnId !== gate.columnId || layout.approvalGate.value !== gate.value,
  };
}
