import { csvRelationDigests, importMapping } from './importCheckpoint';
import { taskWriteSummary } from '../tasks/strandedTasks';
import { preflightRows, sampleLimit, type SyncInput } from '../recordWrites/preflightRows';
import { commitMatchedRows, matchingColumn } from '../recordWrites/matchRows';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { createHash } from 'node:crypto';
import { errorToString } from '@linnya/foundation';
import { z } from 'zod';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import {
  CSV_UNDO_MAX_ROWS,
  type BaseCsvImportRequest,
  type BaseCsvIssue,
  type BaseCsvMapping,
  type BaseCsvPreview,
  type BaseCsvSkippedRow,
  type BaseCsvUndoCreatedRow,
  type BaseCsvUndoUpdatedCell,
} from '../../../shared/definitions/csv';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { changeColumn } from '../columnManagement/manageColumns';
import { writeRowBatch } from '../recordWrites/batch';
import { csvDecoder } from './recordValues';
import { csvImportable, planCsvColumns } from './columnMapping';
import { parseCsv } from './delimitedText';
import { hasPercentMark } from '../../../shared/features/displayColumns/displayValues';
import type { BaseColumn } from '../baseDocument/layout';
import type { BaseLayout } from '../../../shared/features/baseDocument/layout';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { guardAgentChange } from '../recordWrites/agentGuard';
import { findSourceLockedColumns, sourceColumnLockFailure } from '../ingest/locks';
import { clipSampleRows, summarizeCreated, type CreatedRow } from './agentReceipt';

type Runtime = ReturnType<BaseRowsFor>;
export const csvMigration: PluginMigrationDefinition = {
  version: 5,
  description: 'Resumable CSV imports',
  up(db) {
    db.exec(
      `CREATE TABLE base_csv_imports (table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE, intent TEXT NOT NULL, digest TEXT NOT NULL, mapping TEXT NOT NULL, committed INTEGER NOT NULL, PRIMARY KEY(table_id,intent))`
    );
  },
};
function* csvCellIssues(
  rows: string[][],
  columns: ReturnType<typeof planCsvColumns>,
  decode: ReturnType<typeof csvDecoder>,
  percentPlain: BaseCsvMapping['percentPlain']
) {
  for (const [i, row] of rows.entries()) {
    for (const [j, { column, name }] of columns.entries()) {
      if (!column) continue;
      try {
        decode(column, row[j], percentPlain?.[name]);
      } catch (error) {
        yield {
          row: i + 2,
          column: name,
          value: row[j],
          code: 'invalid_cell',
          reason: errorToString(error),
        };
      }
    }
  }
}
/** 把一行 CSV 解成一条新增记录的输入。预检和导入共用，预检才能按导入时的同一套规则检查。 */
function csvRowItem(
  columns: readonly (BaseColumn | null)[],
  names: readonly string[],
  row: readonly string[],
  decode: ReturnType<typeof csvDecoder>,
  percentPlain: BaseCsvMapping['percentPlain']
) {
  return {
    op: 'add' as const,
    cells: Object.fromEntries(
      columns.flatMap((col, j) => {
        if (!col) return [];
        try {
          return [[col.columnId, decode(col, row[j], percentPlain?.[names[j]])]];
        } catch (error) {
          throw new Error(`CSV 列「${names[j]}」：${errorToString(error)}`);
        }
      })
    ),
  };
}
/**
 * Agent 导入时，每一行还要过列权限（所有表）和任务规则（如验收列限制），
 * 由成批写入在写锁里检查。预检逐行跑同一个检查，免得预检说没问题、导入却在第一行失败。
 * 格子本身解不出来的行已经报过，这里跳过。
 */
function* csvAgentRuleIssues(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  planned: ReturnType<typeof planCsvColumns>,
  names: readonly string[],
  rows: string[][],
  decode: ReturnType<typeof csvDecoder>,
  percentPlain: BaseCsvMapping['percentPlain'],
  agent: AgentCaller,
  skip: ReadonlySet<number>,
  summary: ReturnType<typeof taskWriteSummary>
) {
  const bindings = taskBindings(layout);
  const convert = createChangePreparation(runtime, table, layout);
  // 要新建的列还不在表里，也不可能是任务列，只拿已对上的列检查。
  const columns = planned.map(({ match, column }) => (match && column ? column : null));
  for (const [i, row] of rows.entries()) {
    if (skip.has(i + 2)) continue;
    try {
      const plan = guardAgentChange(
        convert(csvRowItem(columns, names, row, decode, percentPlain)),
        layout,
        bindings,
        null,
        agent.conversationId,
        runtime
      );
      summary.add(plan);
    } catch (error) {
      if (!(error instanceof TaskFailure) && !(error instanceof InputFailure)) throw error;
      const field = error.fieldId ?? bindings?.status.columnId;
      const j = columns.findIndex(column => column?.columnId === field);
      yield {
        row: i + 2,
        column: j >= 0 ? names[j] : '',
        value: row[j],
        reason: error.message,
        code: error.code,
      };
    }
  }
}
function* csvSourceLockIssues(
  runtime: Runtime,
  table: string,
  planned: ReturnType<typeof planCsvColumns>,
  names: readonly string[],
  rows: string[][],
  decode: ReturnType<typeof csvDecoder>,
  percentPlain: BaseCsvMapping['percentPlain'],
  skip: ReadonlySet<number>
) {
  const sourceLocks = findSourceLockedColumns(runtime.db, table);
  if (!sourceLocks.size) return;
  for (const [i, row] of rows.entries()) {
    if (skip.has(i + 2)) continue;
    for (const [j, { match, column }] of planned.entries()) {
      if (!match || !column) continue;
      const lock = sourceLocks.get(column.columnId);
      if (!lock) continue;
      if (decode(column, row[j], percentPlain?.[names[j]]) === null) continue;
      const failure = sourceColumnLockFailure(column, lock);
      yield {
        row: i + 2,
        column: names[j],
        value: row[j],
        reason: failure.message,
        code: failure.code,
      };
    }
  }
}
type AgentCaller = { db: PluginSqliteDatabasePort; project: string; conversationId?: string };
/** 文件里会让导入失败的格子：先是解不出来的格子，再检查自动录入列锁与 Agent 任务规则。 */
function* csvRowIssues(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  planned: ReturnType<typeof planCsvColumns>,
  names: readonly string[],
  rows: string[][],
  decode: ReturnType<typeof csvDecoder>,
  percentPlain: BaseCsvMapping['percentPlain'],
  agent: AgentCaller | undefined,
  summary: ReturnType<typeof taskWriteSummary>
) {
  const badRows = new Set<number>();
  for (const issue of csvCellIssues(rows, planned, decode, percentPlain)) {
    badRows.add(issue.row);
    yield issue;
  }
  if (agent)
    yield* csvAgentRuleIssues(
      runtime,
      table,
      layout,
      planned,
      names,
      rows,
      decode,
      percentPlain,
      agent,
      badRows,
      summary
    );
  else
    yield* csvSourceLockIssues(
      runtime,
      table,
      planned,
      names,
      rows,
      decode,
      percentPlain,
      badRows
    );
}
/** 匹配导入或写到唯一字段时，批内冲突要跨整份文件统计。新建的列在建好后才有正式 ID。 */
function matchCsv(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  planned: ReturnType<typeof planCsvColumns>,
  rows: string[][],
  decode: ReturnType<typeof csvDecoder>,
  mapping: BaseCsvMapping,
  agent?: AgentCaller
) {
  const field =
    mapping.match === undefined ? undefined : matchingColumn(layout, mapping.match).columnId;
  const atomic = !!field || planned.some(item => item.column?.unique);
  // 追加到带验收的任务表也可能只跳过状态格，仍沿用普通追加的分段与断点。
  if (!atomic && !(agent && taskBindings(layout)?.roles.acceptance)) return;
  const keyIndex = planned.findIndex(item => item.match?.columnId === field);
  if (field && keyIndex < 0)
    throw new InputFailure('invalid_match_column', 'CSV 必须包含并映射指定的匹配列。', field);
  const columnNames = new Map<string, string>();
  const columnIndices = new Map<string, number>();
  for (const [j, { column, name }] of planned.entries()) {
    if (!column) continue;
    columnNames.set(column.columnId, name);
    columnIndices.set(column.columnId, j);
  }
  const inputs = rows.map((row, i) => {
    const input: SyncInput = {
      row: i + 2,
      cells: {},
      errors: [],
      ...(field && { matchValue: row[keyIndex] }),
    };
    for (const [j, { column, name, proposed }] of planned.entries()) {
      if (!column) continue;
      try {
        const value = decode(column, row[j], mapping.percentPlain?.[name]);
        if (proposed) input.hasNewValue ||= value !== null;
        else input.cells[column.columnId] = { value };
      } catch (error) {
        input.errors.push(new InputFailure('invalid_cell', errorToString(error), column.columnId));
      }
    }
    return input;
  });
  return {
    atomic,
    ...preflightRows(runtime, table, layout, inputs, {
      field,
      agent,
      columnNames,
      valueAt(index, id) {
        const j = columnIndices.get(id);
        return j === undefined ? undefined : rows[index][j];
      },
      skipInvalidRows: mapping.skipInvalidRows,
    }),
  };
}

/** 每个 CSV 列里写进百分比列、又不带 % 的非空格子数；只有这些格子要选读法。 */
function plainPercentCells(rows: string[][], columns: ReturnType<typeof planCsvColumns>) {
  return columns.map(({ column }, j) =>
    column?.type === 'percent' ? rows.filter(row => row[j] && !hasPercentMark(row[j])).length : 0
  );
}
export function previewCsv(
  db: PluginSqliteDatabasePort,
  project: string,
  runtime: Runtime,
  table: string,
  text: string,
  mapping: BaseCsvMapping = {},
  /** Agent 预检时给出，与导入时成批写入的任务检查对应；界面上的人导入不受任务规则限制。 */
  agent?: AgentCaller
): BaseCsvPreview {
  const { names, rows } = parseCsv(text);
  const layout = runtime.layoutFor(table);
  const planned = planCsvColumns(layout, names, rows, mapping);
  const decode = csvDecoder(db, project, runtime.access);
  const plain = plainPercentCells(rows, planned);
  const summary = taskWriteSummary(db, table);
  const matched = matchCsv(runtime, table, layout, planned, rows, decode, mapping, agent);
  let invalidCells = 0,
    issuesTotal = 0;
  let problemRowCount = 0;
  const columnsWithIssues = new Set<string>();
  let lastRow: number | undefined;
  const issues: BaseCsvPreview['issues'][number][] = [];
  // 还没选读法的百分比格子按小数试读：两种读法下能不能读成数是一样的，不算有错。
  for (const issue of matched?.issues ??
    csvRowIssues(
      runtime,
      table,
      layout,
      planned,
      names,
      rows,
      decode,
      mapping.percentPlain,
      agent,
      summary
    )) {
    // 同一格可能同时撞上已有记录和文件中的另一行。两个来源都报告，格数和行数分别去重。
    issuesTotal++;
    // 匹配预检按行排序；普通追加先检查解码，只对解码成功的行再检查任务规则。
    if (lastRow !== issue.row) {
      problemRowCount++;
      columnsWithIssues.clear();
      lastRow = issue.row;
    }
    if (!columnsWithIssues.has(issue.column)) invalidCells++;
    columnsWithIssues.add(issue.column);
    if (issues.length < sampleLimit) issues.push(issue);
  }
  return {
    revision: layout.revision,
    ...(matched?.counts ?? { conflictCount: problemRowCount }),
    ...(matched?.notices ?? summary.fields()),
    targets: layout.columns
      .filter(csvImportable)
      .map(c => ({
        fieldId: c.columnId,
        label: c.label ?? c.columnId,
        type: c.type,
        unique: c.unique === true,
      })),
    count: rows.length,
    sample: agent ? clipSampleRows(rows.slice(0, 20)) : rows.slice(0, 20),
    issues,
    invalidCells,
    issuesTotal,
    columns: planned.map(({ name, match, column, proposed }, j) => ({
      name,
      fieldId: match?.columnId ?? null,
      type: match?.type ?? proposed?.type ?? 'text',
      action: match ? (column ? 'match' : 'skip') : 'createOrSkip',
      plainPercentCells: plain[j],
    })),
  };
}
function csvIssueReason(issue: BaseCsvIssue) {
  return `CSV 列「${issue.column}」：${issue.reason}`;
}
const saved = z.object({ digest: z.string(), mapping: z.string(), committed: z.int() });
export async function importCsv(
  db: PluginSqliteDatabasePort,
  project: string,
  runtime: Runtime,
  req: BaseCsvImportRequest,
  signal?: AbortSignal,
  cli?: { db: PluginSqliteDatabasePort; project: string; conversationId?: string },
  progress?: (committed: number) => void
) {
  const { containerId: table, key } = req,
    { names, rows } = parseCsv(req.text);
  const create = new Set(req.createColumns);
  const compareNames = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) =>
    a < b ? -1 : a > b ? 1 : 0;
  const fields = Object.entries(req.fields ?? {}).sort(compareNames);
  // 无显式映射时沿用原摘要，升级前未完成的导入仍能用原键继续。
  const typeEntries = Object.entries(req.createTypes ?? {});
  const digestFor = (entries: typeof typeEntries) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          req.text,
          ...(req.match !== undefined ? [{ match: req.match }] : []),
          [...create].sort(),
          req.viewId ?? null,
          ...(fields.length ? [fields] : []),
          ...(req.createTypes || req.skipInvalidRows
            ? [
                {
                  types: entries,
                  skipInvalidRows: req.skipInvalidRows === true,
                },
              ]
            : []),
          // 读法只在指定时进摘要，升级前未完成的导入仍能用原键继续；换读法续传会被拒绝。
          ...(req.percentPlain
            ? [{ percentPlain: Object.entries(req.percentPlain).sort(compareNames) }]
            : []),
        ])
      )
      .digest('hex');
  const digest = digestFor([...typeEntries].sort(compareNames));
  const read = () =>
    db
      .prepare(
        'SELECT digest,mapping,committed FROM base_csv_imports WHERE table_id=? AND intent=?'
      )
      .get(table, key);
  const decode = csvDecoder(db, project, runtime.access);
  const state = createWorkspaceWriteTransaction(db, () => {
    signal?.throwIfAborted();
    const previous = read();
    if (previous) {
      const value = saved.parse(previous);
      // 已落库的旧导入保留重试能力；新键的摘要与本机区域设置无关。
      if (
        value.digest !== digest &&
        value.digest !== digestFor([...typeEntries].sort(([a], [b]) => a.localeCompare(b)))
      )
        throw new Error('此幂等键已用于不同文件或映射。');
      return { mapping: value.mapping, committed: value.committed, resuming: true };
    }
    const layout = runtime.layoutFor(table),
      revision = layout.revision;
    const types = {
      ...Object.fromEntries([...create].map(name => [name, 'text' as const])),
      ...req.createTypes,
    };
    const columns = planCsvColumns(layout, names, rows, {
      fields: req.fields,
      createTypes: types,
      percentPlain: req.percentPlain,
    });
    if (revision !== req.expectedRevision) throw new Error('表格已更改，请重新预览导入内容。');
    // 0.25 可能是 25% 也可能是 0.25%，猜错了整列差一百倍，所以没选读法就不开始写。
    const plain = plainPercentCells(rows, columns);
    const unread = columns.findIndex(({ name }, j) => plain[j] > 0 && !req.percentPlain?.[name]);
    if (unread >= 0) {
      const count = plain[unread];
      return {
        ok: false as const,
        committed: 0,
        total: rows.length,
        failedRow: null,
        message: `CSV 列“${names[unread]}”中有 ${count} 个单元格的值不含 %。请选择按百分数（25 表示 25%）或小数（0.25 表示 25%）导入。`,
        skipped: [],
      };
    }
    const byRow = new Map<number, BaseCsvIssue[]>();
    // 首次严格导入先校验文件；零行失败时表结构与幂等键均保持原样。
    const summary = taskWriteSummary(db, table);
    const matched = matchCsv(runtime, table, layout, columns, rows, decode, req, cli);
    for (const issue of matched?.issues ??
      csvRowIssues(
        runtime,
        table,
        layout,
        columns,
        names,
        rows,
        decode,
        req.percentPlain,
        cli,
        summary
      )) {
      if (!req.skipInvalidRows)
        return {
          ok: false as const,
          committed: 0,
          total: rows.length,
          ...matched?.counts,
          // 普通追加的解析失败原来只有整次导入错误码，保留调用方已使用的退出合同。
          ...(matched || issue.code !== 'invalid_cell' ? { code: issue.code } : {}),
          failedRow: issue.row,
          message: csvIssueReason(issue),
          skipped: [],
        };
      const issues = byRow.get(issue.row) ?? [];
      issues.push(issue);
      byRow.set(issue.row, issues);
    }
    // 跳过清单按行计数。保留每个原因的列和引用，不能只把多条命令行文案连起来。
    const skipped: BaseCsvSkippedRow[] = Array.from(byRow.values(), issues => ({
      ...issues[0],
      reason: issues.map(csvIssueReason).join('；'),
      ...(issues.length > 1 && { issues }),
    })).sort((a, b) => a.row - b.row);
    let version = revision;
    const ids = columns.map(({ column, match, proposed, name }) => {
      if (match || !proposed) return column?.columnId ?? null;
      const result = changeColumn(db, project, {
        kind: 'create',
        containerId: table,
        viewId: req.viewId ?? null,
        expectedLayoutRevision: version,
        name,
        type: proposed.type,
        options: proposed.options?.map(({ name }) => ({ name })),
        allowSimilar: true,
      });
      if (!result.ok) throw new Error(result.message);
      version = result.result.revision;
      return result.result.columnId;
    });
    if (!ids.some(Boolean)) throw new Error('请至少选择一列进行导入。');
    if (matched?.atomic) {
      let plan = matched;
      if (version !== revision) {
        // 创建列会给选项分配新 ID，重新走正式列解析。建列和记录写入共用外层事务。
        const current = runtime.layoutFor(table);
        const mapped = planCsvColumns(current, names, rows, {
          fields: Object.fromEntries(names.map((name, i) => [name, ids[i]])),
        });
        const final = matchCsv(runtime, table, current, mapped, rows, decode, req, cli);
        if (
          !final ||
          final.valid.some((item, i) => item.row !== matched.valid[i]?.row) ||
          final.valid.length !== matched.valid.length
        )
          throw new InputFailure('invalid_cell', '新建列的值与预检结果不一致，请重新预检。');
        plan = final;
      }
      // 仅界面导入且记录数在上限内时记录旧值快照；CLI 不走界面撤销栈，超大文件不占用内存。
      const trackUndo = !cli && plan.valid.length <= CSV_UNDO_MAX_ROWS;
      const beforeByRow = new Map<string, { revision: number; cells: Record<string, JsonValue> }>();
      if (trackUndo) {
        for (const item of plan.valid) {
          const change = item.plan.change;
          if (change.kind !== 'set') continue;
          const fieldIds = Object.keys(change.cells);
          if (!fieldIds.length) continue;
          const current = runtime.access.records.read(change.id);
          if (!current) continue;
          const cells: Record<string, JsonValue> = {};
          for (const fieldId of fieldIds) {
            cells[fieldId] = JsonValueSchema.parse(current.values[fieldId] ?? null);
          }
          beforeByRow.set(change.id, { revision: change.expectedRevision, cells });
        }
      }
      const { receipts: written, changedCount } = commitMatchedRows(
        runtime,
        table,
        plan.valid.map(item => item.plan),
        signal
      );
      let undo:
        | { createdRows: BaseCsvUndoCreatedRow[]; updatedCells: BaseCsvUndoUpdatedCell[] }
        | undefined;
      if (trackUndo) {
        const createdRows: BaseCsvUndoCreatedRow[] = [];
        const updatedCells: BaseCsvUndoUpdatedCell[] = [];
        for (const item of written) {
          if (item.op === 'add') {
            createdRows.push({ rowId: item.id, version: item.revision });
            continue;
          }
          const before = beforeByRow.get(item.id);
          if (!before || item.revision === before.revision) continue;
          const after = runtime.access.records.read(item.id);
          if (!after) continue;
          for (const [columnId, beforeValue] of Object.entries(before.cells)) {
            updatedCells.push({
              rowId: item.id,
              columnId,
              beforeValue,
              afterValue: JsonValueSchema.parse(after.values[columnId] ?? null),
              baseVersion: before.revision,
              version: item.revision,
            });
          }
        }
        if (createdRows.length || updatedCells.length) {
          undo = { createdRows, updatedCells };
        }
      }
      const created = written.flatMap((item, i) =>
        item.op === 'add' ? [{ row: plan.valid[i].row, id: item.id }] : []
      );
      const mapping = JSON.stringify({
        ids,
        skipped,
        ...plan.counts,
        ...(req.match && { changedCount }),
        ...plan.notices,
      });
      db.prepare('INSERT INTO base_csv_imports VALUES (?,?,?,?,?)').run(
        table,
        key,
        digest,
        mapping,
        written.length
      );
      return { mapping, committed: written.length, created: summarizeCreated(created), undo };
    }
    // 跳过清单随首次映射保存，断点重试时之前的坏行不会因选项变化而挤占偏移。
    // 续传与重放沿用首次预检的整份文件行数，不能只统计最后一个分段。
    const notices = matched
      ? {
          ...matched.notices,
          conflictCount: matched.counts.conflictCount,
          approvalRequiredCount: matched.counts.approvalRequiredCount,
          skippedCells: matched.counts.skippedCells,
        }
      : summary.fields();
    const relationDigests = csvRelationDigests(
      columns.map(({ column }) => column), rows, new Set(byRow.keys()), decode
    );
    const mapping = JSON.stringify(
      matched || req.skipInvalidRows || notices.strandedTasks || relationDigests.length
        ? { ids, skipped, ...notices, relationDigests }
        : ids
    );
    db.prepare('INSERT INTO base_csv_imports VALUES (?,?,?,?,0)').run(table, key, digest, mapping);
    return { mapping, committed: 0 };
  })();
  if (state.ok === false) return state;
  const { ids, skipped, relationDigests, ...counts } = importMapping.parse(JSON.parse(state.mapping));
  if ('createdCount' in counts)
    return {
      ok: true as const,
      committed: state.committed,
      total: rows.length,
      skipped,
      ...counts,
      ...state.created,
      ...(state.undo && { undo: state.undo }),
    };
  // 续传按首次映射排除受保护的状态格，避免把原 CSV 中的完成状态再次交给写入端口。
  const partial = new Map(
    'skippedCells' in counts ? counts.skippedCells?.map(cell => [cell.row, cell.column]) : []
  );
  const omitted = new Set(skipped.map(issue => issue.row));
  const valid = rows
    .map((cells, i) => ({ cells, row: i + 2 }))
    .filter(entry => !omitted.has(entry.row));
  let committed = state.committed;
  const receipt = { total: rows.length, skipped };
  if (committed === valid.length) return { ok: true as const, committed, ...receipt, ...counts };
  const layout = runtime.layoutFor(table);
  const columns = ids.map(id => {
    if (id === null) return null;
    const c = layout.columns.find(c => c.columnId === id);
    if (!c || !csvImportable(c)) throw new Error('待导入的列已不可用，请核对已导入的记录。');
    return c;
  });
  let failedRow: number | null = null;
  // Agent 导入后常要给新行建关联；回执按文件行号给出这次写入的行 ID，免得再整表读一遍。
  // 界面导入在撤销上限内收集本次调用已提交的行 ID 与版本（含中途停止前已提交的分段），不写进断点表。
  const created: CreatedRow[] = [];
  const createdReceipt = () => (cli ? summarizeCreated(created) : {});
  const trackUndo = !cli && valid.length <= CSV_UNDO_MAX_ROWS;
  const undoCreatedRows: BaseCsvUndoCreatedRow[] = [];
  const undoReceipt = () =>
    undoCreatedRows.length
      ? { undo: { createdRows: undoCreatedRows, updatedCells: [] as BaseCsvUndoUpdatedCell[] } }
      : {};
  try {
    if (state.resuming) {
      const actual = new Map(csvRelationDigests(columns, rows, omitted, decode));
      const expected = new Map(relationDigests);
      for (const index of new Set([...actual.keys(), ...expected.keys()])) {
        if (expected.get(index) !== actual.get(index)) {
          throw new Error(`无法确认「${names[index]}」的关联目标与首次导入一致，已停止续传。请核对已导入的记录。`);
        }
      }
    }
    const items = valid.slice(committed).map(entry => {
      failedRow = entry.row;
      const omittedColumn = partial.get(entry.row);
      const selected =
        omittedColumn === undefined
          ? columns
          : columns.map((col, j) => (names[j] === omittedColumn ? null : col));
      return csvRowItem(selected, names, entry.cells, decode, req.percentPlain);
    });
    const result = await writeRowBatch(runtime, table, items, 'chunked', signal, cli, {
      db,
      advance(count) {
        // 记录写入和偏移推进持有同一把写锁；并发重送的旧偏移使整批回滚。
        const updated = db
          .prepare(
            'UPDATE base_csv_imports SET committed=committed+? WHERE table_id=? AND intent=? AND committed=? RETURNING committed'
          )
          .get(count, table, key, committed);
        if (!updated) throw new Error('其他请求已更新导入进度，请使用原幂等键重试。');
        committed += count;
      },
      report(receipts) {
        if (cli) {
          const first = state.committed + created.length;
          receipts.forEach((written, i) =>
            created.push({ row: valid[first + i].row, id: written.id })
          );
        } else if (trackUndo) {
          for (const written of receipts) {
            undoCreatedRows.push({ rowId: written.id, version: written.revision });
          }
        }
        progress?.(committed);
      },
    });
    if (!result.ok)
      return {
        ok: false as const,
        committed: saved.parse(read()).committed,
        ...receipt,
        ...createdReceipt(),
        ...undoReceipt(),
        code: result.code,
        message: result.message,
        failedRow:
          result.failedIndex === null ? null : valid[state.committed + result.failedIndex].row,
      };
    return {
      ok: true as const,
      committed,
      ...receipt,
      ...counts,
      ...createdReceipt(),
      ...undoReceipt(),
    };
  } catch (error) {
    return {
      ok: false as const,
      committed: saved.parse(read()).committed,
      ...receipt,
      ...createdReceipt(),
      ...undoReceipt(),
      failedRow,
      message: errorToString(error),
    };
  }
}
