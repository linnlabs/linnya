import { taskWriteSummary } from '../tasks/strandedTasks';
import { strandedTasksSchema } from '../../../shared/features/tasks/messages';
import { uniqueIssues } from '../recordWrites/uniqueConflicts';
import type { AgentWritePlan } from '../tasks/functions/taskRules';
import { commitMatchedRows, matchingColumn, prepareMatchedRows } from '../recordWrites/matchRows';
import { createHash } from 'node:crypto';
import { errorToString } from '@linnya/foundation';
import { z } from 'zod';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type {
  BaseCsvMapping,
  BaseCsvSkippedRow,
  BaseCsvImportRequest,
  BaseCsvPreview,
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
import { taskBindings } from '../tasks/bindings';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { guardAgentChange } from '../recordWrites/agentGuard';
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
        yield { row: i + 2, column: name, reason: errorToString(error) };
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
 * Agent 导入时，每一行还要过列权限（所有表）和任务规则（如验收门限制），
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
  const bindings = taskBindings(agent.db, agent.project, table, layout);
  const convert = createChangePreparation(runtime, table, layout);
  // 要新建的列还不在表里，也不可能是任务角色列，只拿已对上的列检查。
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
      const j = columns.findIndex(column => column?.columnId === error.fieldId);
      yield { row: i + 2, column: j >= 0 ? names[j] : '', reason: error.message, code: error.code };
    }
  }
}
type AgentCaller = { db: PluginSqliteDatabasePort; project: string; conversationId?: string };
/** 文件里会让导入失败的格子：先是解不出来的格子，Agent 导入时再加上违反任务规则的行。 */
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
}
/** 匹配导入或写到唯一字段时，批内冲突要跨整份文件统计。新建的列在建好后才有正式 ID。 */
function matchCsv(
  runtime: Runtime,
  table: string,
  layout: BaseLayout,
  planned: ReturnType<typeof planCsvColumns>,
  names: string[],
  rows: string[][],
  decode: ReturnType<typeof csvDecoder>,
  mapping: BaseCsvMapping,
  agent?: AgentCaller
) {
  const field =
    mapping.match === undefined ? undefined : matchingColumn(layout, mapping.match).columnId;
  if (!field && !planned.some(item => item.column?.unique)) return;
  const columns = planned.map(plan => (plan.match && plan.column ? plan.column : null));
  const keyIndex = columns.findIndex(column => column?.columnId === field);
  if (field && keyIndex < 0)
    throw new InputFailure('invalid_match_column', 'CSV 必须包含并映射指定的匹配列。', field);
  const issues: BaseCsvPreview['issues'][number][] = [
    ...csvCellIssues(rows, planned, decode, mapping.percentPlain),
  ];
  const bad = new Set(issues.map(issue => issue.row));
  // 匹配使用解码后的数值与时刻。无效格沿用逐格问题，不参与键冲突统计。
  const keyColumn = columns[keyIndex];
  const prepare =
    field && keyColumn
      ? prepareMatchedRows(
          runtime,
          table,
          layout,
          field,
          rows.map((row, i) =>
            bad.has(i + 2)
              ? null
              : decode(keyColumn, row[keyIndex], mapping.percentPlain?.[names[keyIndex]])
          ),
          agent?.conversationId
        )
      : undefined;
  const convert = createChangePreparation(runtime, table, layout);
  const bindings =
    !prepare && agent ? taskBindings(runtime.db, runtime.projectId, table, layout) : null;
  const valid: { row: number; plan: AgentWritePlan }[] = [];
  for (const [i, row] of rows.entries()) {
    if (bad.has(i + 2)) continue;
    try {
      const item = csvRowItem(columns, names, row, decode, mapping.percentPlain);
      if (prepare) valid.push({ row: i + 2, plan: prepare(item.cells, i) });
      else {
        const change = convert(item);
        const plan = agent
          ? guardAgentChange(change, layout, bindings, null, agent.conversationId, runtime)
          : { change };
        valid.push({ row: i + 2, plan });
      }
    } catch (error) {
      if (!(error instanceof InputFailure || error instanceof TaskFailure)) throw error;
      const j = columns.findIndex(column => column?.columnId === error.fieldId);
      issues.push({
        row: i + 2,
        column: names[j < 0 ? keyIndex : j],
        reason: error.message,
        code: error.code,
      });
    }
  }
  const conflicts = uniqueIssues(
    runtime,
    table,
    layout,
    valid.map(item => item.plan.change),
    field
  );
  const skipped = new Set(conflicts.map(c => c.index));
  for (const issue of conflicts) {
    const j = columns.findIndex(col => col?.columnId === issue.fieldId);
    const reason =
      issue.conflictIndex === undefined
        ? issue.message
        : `不允许重复，与 CSV 第 ${valid[issue.conflictIndex].row} 行重复。`;
    issues.push({ row: valid[issue.index].row, column: names[j], reason, code: 'unique_conflict' });
  }
  const accepted = valid.filter((_, i) => !skipped.has(i));
  // 被跳过的冲突行不能进入成功提示，预检与正式导入共用同一份选行结果。
  const summary = taskWriteSummary(runtime.db, table);
  for (const item of accepted) summary.add(item.plan);
  const createdCount = accepted.filter(item => item.plan.change.kind === 'create').length;
  return {
    valid: accepted,
    notices: summary.fields(),
    issues: issues.sort((a, b) => a.row - b.row),
    counts: {
      createdCount,
      updatedCount: accepted.length - createdCount,
      conflictCount: rows.length - accepted.length,
    },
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
  const matched = matchCsv(runtime, table, layout, planned, names, rows, decode, mapping, agent);
  let invalidCells = 0;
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
    invalidCells++;
    if (issues.length < 20) issues.push(issue);
  }
  return {
    revision: layout.revision,
    ...matched?.counts,
    ...(matched?.notices ?? summary.fields()),
    targets: layout.columns
      .filter(csvImportable)
      .map(c => ({ fieldId: c.columnId, label: c.label ?? c.columnId, type: c.type })),
    count: rows.length,
    sample: agent ? clipSampleRows(rows.slice(0, 20)) : rows.slice(0, 20),
    issues,
    invalidCells,
    columns: planned.map(({ name, match, column, proposed }, j) => ({
      name,
      fieldId: match?.columnId ?? null,
      type: match?.type ?? proposed?.type ?? 'text',
      action: match ? (column ? 'match' : 'skip') : 'createOrSkip',
      plainPercentCells: plain[j],
    })),
  };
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
      return { mapping: value.mapping, committed: value.committed };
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
        message: `CSV 列「${names[unread]}」有 ${count} 格不带 %，请选这些数按百分数（25 即 25%）还是按小数（0.25 即 25%）读。`,
        skipped: [],
      };
    }
    const skipped: BaseCsvSkippedRow[] = [];
    // 首次严格导入先校验文件；零行失败时表结构与幂等键均保持原样。
    const decode = csvDecoder(db, project, runtime.access);
    const summary = taskWriteSummary(db, table);
    const matched = matchCsv(runtime, table, layout, columns, names, rows, decode, req, cli);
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
      const reason = `CSV 列「${issue.column}」：${issue.reason}`;
      if (!req.skipInvalidRows)
        return {
          ok: false as const,
          committed: 0,
          total: rows.length,
          ...matched?.counts,
          ...('code' in issue && typeof issue.code === 'string' && { code: issue.code }),
          failedRow: issue.row,
          message: reason,
          skipped: [],
        };
      const last = skipped[skipped.length - 1];
      if (last?.row === issue.row)
        skipped[skipped.length - 1] = { row: issue.row, reason: `${last.reason}；${reason}` };
      else skipped.push({ row: issue.row, reason });
    }
    // 任务规则的问题排在格子问题之后检查，按行号排回去。
    skipped.sort((a, b) => a.row - b.row);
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
    if (matched) {
      let plan = matched;
      if (version !== revision) {
        // 创建列会给选项分配新 ID，重新走正式列解析。建列和记录写入共用外层事务。
        const current = runtime.layoutFor(table);
        const mapped = planCsvColumns(current, names, rows, {
          fields: Object.fromEntries(names.map((name, i) => [name, ids[i]])),
        });
        const final = matchCsv(runtime, table, current, mapped, names, rows, decode, req, cli);
        if (
          !final ||
          final.valid.some((item, i) => item.row !== matched.valid[i]?.row) ||
          final.valid.length !== matched.valid.length
        )
          throw new InputFailure('invalid_cell', '新建列的值与预检结果不一致，请重新预检。');
        plan = final;
      }
      const written = commitMatchedRows(
        runtime,
        table,
        plan.valid.map(item => item.plan),
        signal
      );
      const created = written.flatMap((item, i) =>
        item.op === 'add' ? [{ row: plan.valid[i].row, id: item.id }] : []
      );
      const mapping = JSON.stringify({ ids, skipped, ...plan.counts, ...plan.notices });
      db.prepare('INSERT INTO base_csv_imports VALUES (?,?,?,?,?)').run(
        table,
        key,
        digest,
        mapping,
        written.length
      );
      return { mapping, committed: written.length, created: summarizeCreated(created) };
    }
    // 跳过清单随首次映射保存，断点重试时之前的坏行不会因选项变化而挤占偏移。
    // 续传与重放沿用首次预检的整份文件行数，不能只统计最后一个分段。
    const notices = summary.fields();
    const mapping = JSON.stringify(
      req.skipInvalidRows || notices.strandedTasks ? { ids, skipped, ...notices } : ids
    );
    db.prepare('INSERT INTO base_csv_imports VALUES (?,?,?,?,0)').run(table, key, digest, mapping);
    return { mapping, committed: 0 };
  })();
  if (state.ok === false) return state;
  const idList = z.array(z.string().nullable());
  const stored = z
    .union([
      idList.transform(ids => ({ ids, skipped: [] })),
      z.object({
        ids: idList,
        skipped: z.array(z.object({ row: z.int(), reason: z.string() })),
        strandedTasks: strandedTasksSchema.optional(),
        createdCount: z.int().optional(),
        updatedCount: z.int().optional(),
        conflictCount: z.int().optional(),
      }),
    ])
    .parse(JSON.parse(state.mapping));
  const { ids, skipped, ...counts } = stored;
  if ('createdCount' in counts)
    return {
      ok: true as const,
      committed: state.committed,
      total: rows.length,
      skipped,
      ...counts,
      ...state.created,
    };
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
    if (!c || !csvImportable(c)) throw new Error('要导入的列已不可用，请核对已导入的记录。');
    return c;
  });
  const decode = csvDecoder(db, project, runtime.access);
  let failedRow = committed + 2;
  // Agent 导入后常要给新行建关联；回执按文件行号给出这次写入的行 ID，免得再整表读一遍。
  // 界面导入用不上，不收集（大文件的 ID 清单不该常驻在任务状态里）。
  const created: CreatedRow[] = [];
  const createdReceipt = () => (cli ? summarizeCreated(created) : {});
  try {
    const items = valid.slice(committed).map(entry => {
      failedRow = entry.row;
      return csvRowItem(columns, names, entry.cells, decode, req.percentPlain);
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
        if (!updated) throw new Error('另一个调用已推进本次导入，请用原键重试。');
        committed += count;
      },
      report(receipts) {
        if (cli) {
          const first = state.committed + created.length;
          receipts.forEach((written, i) =>
            created.push({ row: valid[first + i].row, id: written.id })
          );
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
        code: result.code,
        message: result.message,
        failedRow:
          result.failedIndex === null ? null : valid[state.committed + result.failedIndex].row,
      };
    return { ok: true as const, committed, ...receipt, ...counts, ...createdReceipt() };
  } catch (error) {
    return {
      ok: false as const,
      committed: saved.parse(read()).committed,
      ...receipt,
      ...createdReceipt(),
      failedRow,
      message: errorToString(error),
    };
  }
}
