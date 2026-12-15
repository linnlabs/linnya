import type {
  SemanticRecordCellWrite,
  SemanticRecordChange,
} from '@plugin/backend/semanticRecords';
import type { BaseCsvPreview } from '../../../shared/definitions/csv';
import type { BaseLayout } from '../baseDocument/layout';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { taskBindings, TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { withoutUnchangedCells, type AgentWritePlan } from '../tasks/functions/taskRules';
import { taskWriteSummary } from '../tasks/strandedTasks';
import { guardAgentChange } from './agentGuard';
import { matchByIndex } from './matchRows';
import { appendPositions, InputFailure } from './prepareChange';
import { uniqueIssues } from './uniqueConflicts';

type Runtime = ReturnType<BaseRowsFor>;
export const sampleLimit = 20;
export interface SyncInput {
  row: number;
  cells: Record<string, SemanticRecordCellWrite>;
  matchValue?: string | number;
  errors: InputFailure[];
  /** CSV 新建列未取得正式 ID，首轮预检只能判断是否有值。 */
  hasNewValue?: boolean;
}
interface PlannedRow {
  index: number;
  row: number;
  plan: AgentWritePlan;
  changed: boolean;
  protectedCells: TaskFailure[];
}
export function issueSummary<T>(issues: readonly T[], total = issues.length) {
  const sample = issues.slice(0, sampleLimit);
  return { issues: sample, issuesTotal: total, issuesTruncated: sample.length < total };
}

/** 只查实际会改动的行和列。取样到上限后仍计数，不能把预检样本数当成覆盖总数。 */
function overwrittenCells(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  inputs: SyncInput[],
  valid: PlannedRow[]
) {
  const writes = valid.flatMap(({ index, plan: { change } }) =>
    change.kind === 'set' && Object.keys(change.cells).length ? [{ index, change }] : []
  );
  const labels = new Map(layout.columns.map(col => [col.columnId, col.label ?? col.columnId]));
  const samples: NonNullable<BaseCsvPreview['userOverwrites']>[number][] = [];
  let total = 0;
  for (let start = 0; start < writes.length; start += 256) {
    const page = writes.slice(start, start + 256);
    const fields = new Set(page.flatMap(({ change }) => Object.keys(change.cells)));
    const sources = runtime.access.records.readCellSources(
      table,
      page.map(({ change }) => change.id),
      [...fields]
    );
    for (const { index, change } of page) {
      const { row, matchValue } = inputs[index];
      if (matchValue === undefined) continue;
      for (const field of Object.keys(change.cells)) {
        if (sources.get(change.id)?.get(field)?.kind !== 'user') continue;
        total++;
        if (samples.length < sampleLimit)
          samples.push({ row, matchValue, column: labels.get(field) ?? field });
      }
    }
  }
  return {
    userOverwrites: samples,
    userOverwritesTotal: total,
    userOverwritesTruncated: total > samples.length,
  };
}

/** CSV 和 JSON 只负责把输入解成格值。匹配、权限、任务保护、唯一检查与变更统计共享这一次预检。 */
export function preflightRows(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  inputs: SyncInput[],
  options: {
    field?: string;
    agent?: { conversationId?: string };
    skipInvalidRows?: boolean;
    columnNames: ReadonlyMap<string, string>;
  }
) {
  const { field, agent, columnNames } = options;
  const find = field
    ? matchByIndex(
        runtime,
        table,
        layout,
        field,
        inputs.map(input => input.cells[field]?.value)
      )
    : undefined;
  const bindings = taskBindings(layout);
  const nextPosition = appendPositions(runtime.access.records, table);
  const candidates: PlannedRow[] = [];
  const problems: { index: number; error: InputFailure | TaskFailure }[] = [];
  let matchedCount = 0;
  for (const [index, input] of inputs.entries()) {
    const { cells, row, errors } = input;
    const firstProblem = problems.length;
    for (const error of errors) problems.push({ index, error });
    if (field && errors.some(error => error.fieldId === field)) continue;
    try {
      const current = find?.(index) ?? null;
      if (current) matchedCount++;
      const requested: SemanticRecordChange = current
        ? { kind: 'set', id: current.id, expectedRevision: current.revision, cells }
        : {
            kind: 'create',
            containerId: table,
            expectedRevision: 0,
            positionKey: nextPosition(),
            cells,
          };
      const protectedCells: TaskFailure[] = [];
      const plan = agent
        ? guardAgentChange(requested, layout, bindings, current, agent.conversationId, runtime, {
            onColumnIssue: error => problems.push({ index, error }),
            onProtectedCell: issue => protectedCells.push(issue),
          })
        : { change: requested };
      // 校验后才去掉相同值，列权限和任务授权仍生效。重跑不应让未改动的格子失去用户来源。
      const change = plan.change;
      if (current && change.kind === 'set') plan.change = withoutUnchangedCells(change, current);
      const changed =
        !!input.hasNewValue ||
        (plan.change.kind === 'set' && Object.keys(plan.change.cells).length > 0);
      // 只剩被拦的状态时不新建空任务；部分可新增时由登记规则填默认待办。
      const writable = current
        ? changed
        : input.hasNewValue ||
          Object.entries(cells).some(
            ([id, cell]) =>
              cell.value !== null && !protectedCells.some(issue => issue.fieldId === id)
          );
      // 解析和列权限问题始终阻止整行，只有任务保护可在明确要求时按格跳过。
      const invalid = problems.length > firstProblem;
      if (protectedCells.length && (!options.skipInvalidRows || !writable || invalid)) {
        for (const error of protectedCells) problems.push({ index, error });
        continue;
      }
      if (!invalid) candidates.push({ index, row, plan, changed, protectedCells });
    } catch (error) {
      if (!(error instanceof InputFailure || error instanceof TaskFailure)) throw error;
      problems.push({ index, error });
    }
  }
  // 冲突索引指向候选数组，回执要还原到原文件中的位置。
  const conflicts = uniqueIssues(
    runtime,
    table,
    layout,
    candidates.map(item => item.plan.change),
    field
  ).map(issue => ({
    ...issue,
    index: candidates[issue.index].index,
    conflictIndex:
      issue.conflictIndex === undefined ? undefined : candidates[issue.conflictIndex].index,
  }));
  const excluded = new Set(conflicts.map(issue => issue.index));
  for (const { index, conflictIndex, fieldId, message } of conflicts) {
    const reason =
      conflictIndex === undefined
        ? message
        : `该值与第 ${inputs[conflictIndex].row} 行重复，此列不允许重复。`;
    problems.push({ index, error: new InputFailure('unique_conflict', reason, fieldId) });
  }
  const valid = candidates.filter(item => !excluded.has(item.index));
  const summary = taskWriteSummary(runtime.db, table);
  valid.forEach(({ plan }) => summary.add(plan));
  const location = (index: number, error: InputFailure | TaskFailure) => {
    const { row, matchValue } = inputs[index];
    const id = error.fieldId ?? field ?? '';
    return {
      row,
      ...(matchValue !== undefined && { matchValue }),
      column: columnNames.get(id) ?? id,
      code: error.code,
      reason: error.message,
    };
  };
  const issues = problems
    .sort((a, b) => a.index - b.index)
    .map(({ index, error }) => location(index, error));
  const skippedCells = valid.flatMap(item =>
    item.protectedCells.map(error => location(item.index, error))
  );
  const approvals = new Set(
    [...issues, ...skippedCells]
      .filter(issue => issue.code === 'approval_required')
      .map(issue => issue.row)
  );
  const createdCount = valid.filter(item => item.plan.change.kind === 'create').length;
  return {
    valid,
    issues,
    conflicts,
    first: problems[0],
    notices: summary.fields(),
    counts: {
      createdCount,
      updatedCount: valid.length - createdCount,
      conflictCount: new Set(
        issues.filter(issue => issue.code !== 'approval_required').map(issue => issue.row)
      ).size,
      approvalRequiredCount: approvals.size,
      ...(skippedCells.length && { skippedCells }),
      ...(field && {
        matchedCount,
        changedCount: valid.filter(item => item.plan.change.kind === 'set' && item.changed).length,
        ...overwrittenCells(runtime, table, layout, inputs, valid),
      }),
    },
  };
}
