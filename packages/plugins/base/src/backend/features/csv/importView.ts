import { createHash } from 'node:crypto';
import { errorToString } from '@linnya/foundation';
import { z } from 'zod';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseCsvImportRequest, BaseCsvPreview } from '../../../shared/definitions/csv';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { changeColumn } from '../columnManagement/manageColumns';
import { writeRowBatch } from '../recordWrites/batch';
import { csvDecoder } from './recordValues';
import { parseCsv } from './delimitedText';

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
type CsvFieldMapping = Readonly<Record<string, string>>;
function matchColumns(
  runtime: Runtime,
  table: string,
  names: readonly string[],
  fields?: CsvFieldMapping
) {
  const layout = runtime.layoutFor(table);
  const mapping = new Map(Object.entries(fields ?? {}));
  for (const header of mapping.keys())
    if (!names.includes(header)) throw new Error(`CSV 中没有列 ${header}。`);
  const used = new Set<string>();
  const columns = names.map(name => {
    const fieldId = mapping.get(name);
    const found =
      fieldId === undefined
        ? layout.columns.filter(c => (c.label ?? c.columnId) === name)
        : layout.columns.filter(c => c.columnId === fieldId);
    if (found.length > 1) throw new Error(`表中有多个字段叫 ${name}。`);
    const column = found[0];
    if (!column && fieldId !== undefined) throw new Error(`为 ${name} 指定的目标字段已不存在。`);
    if (column) {
      if (used.has(column.columnId)) throw new Error(`多个 CSV 列指向同一目标字段：${name}。`);
      used.add(column.columnId);
    }
    return column ?? null;
  });
  return { columns, revision: layout.revision };
}
export function previewCsv(
  db: PluginSqliteDatabasePort,
  project: string,
  runtime: Runtime,
  table: string,
  text: string,
  fields?: CsvFieldMapping
): BaseCsvPreview {
  const { names, rows } = parseCsv(text);
  const { columns, revision } = matchColumns(runtime, table, names, fields);
  const decode = csvDecoder(db, project, runtime.access);
  let invalidCells = 0;
  const issues: BaseCsvPreview['issues'][number][] = [];
  for (const [i, row] of rows.entries())
    for (const [j, c] of columns.entries()) {
      if (!c || c.type === 'image' || c.generation) continue;
      try {
        decode(c, row[j]);
      } catch (error) {
        invalidCells++;
        if (issues.length < 20)
          issues.push({ row: i + 2, column: names[j], reason: errorToString(error) });
      }
    }
  return {
    revision,
    count: rows.length,
    sample: rows.slice(0, 20),
    issues,
    invalidCells,
    columns: names.map((name, j) => {
      const c = columns[j];
      return {
        name,
        fieldId: c?.columnId ?? null,
        type: c?.type ?? 'text',
        action: c ? (c.type === 'image' || c.generation ? 'skip' : 'match') : 'createOrSkip',
      };
    }),
  };
}
const saved = z.object({ digest: z.string(), mapping: z.string(), committed: z.int() });
export async function importCsv(
  db: PluginSqliteDatabasePort,
  project: string,
  runtime: Runtime,
  req: BaseCsvImportRequest & { readonly fields?: CsvFieldMapping },
  signal?: AbortSignal,
  cli?: { db: PluginSqliteDatabasePort; project: string; conversationId?: string },
  progress?: (committed: number) => void
) {
  const { containerId: table, key } = req,
    { names, rows } = parseCsv(req.text);
  const create = new Set(req.createColumns);
  const fields = Object.entries(req.fields ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // 无显式映射时沿用原摘要，升级前未完成的导入仍能用原键继续。
  const intent = [
    req.text,
    [...create].sort(),
    req.viewId ?? null,
    ...(fields.length ? [fields] : []),
  ];
  const digest = createHash('sha256').update(JSON.stringify(intent)).digest('hex');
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
      if (value.digest !== digest) throw new Error('此幂等键已用于不同文件或映射。');
      return value;
    }
    const { revision, columns } = matchColumns(runtime, table, names, req.fields);
    if (revision !== req.expectedRevision) throw new Error('布局已变化，请重新预检。');
    if ([...create].some(name => !names.includes(name) || columns[names.indexOf(name)]))
      throw new Error('只能选择 CSV 中未匹配的列名新建。');
    let version = revision;
    const ids = columns.map((col, j) => {
      if (col) return col.type === 'image' || col.generation ? null : col.columnId;
      if (!create.has(names[j])) return null;
      const result = changeColumn(db, project, {
        kind: 'create',
        containerId: table,
        viewId: req.viewId ?? null,
        expectedLayoutRevision: version,
        name: names[j],
        type: 'text',
        allowSimilar: true,
      });
      if (!result.ok) throw new Error(result.message);
      version = result.result.revision;
      return result.result.columnId;
    });
    if (!ids.some(Boolean)) throw new Error('至少选择一个可导入的字段。');
    const mapping = JSON.stringify(ids);
    db.prepare('INSERT INTO base_csv_imports VALUES (?,?,?,?,0)').run(table, key, digest, mapping);
    return { mapping, committed: 0 };
  })();
  const ids = z.array(z.string().nullable()).parse(JSON.parse(state.mapping));
  let committed = state.committed;
  if (committed === rows.length) return { ok: true, committed, total: rows.length };
  const layout = runtime.layoutFor(table);
  const columns = ids.map(id => {
    if (id === null) return null;
    const c = layout.columns.find(c => c.columnId === id);
    if (!c || c.generation || c.type === 'image')
      throw new Error('导入字段已不可用，请核对已写入的行。');
    return c;
  });
  const decode = csvDecoder(db, project, runtime.access);
  let failedRow = committed + 2;
  try {
    const items = rows.slice(committed).map((row, i) => {
      failedRow = committed + i + 2;
      return {
        op: 'add',
        cells: Object.fromEntries(
          columns.flatMap((col, j) => {
            if (!col) return [];
            try {
              return [[col.columnId, decode(col, row[j])]];
            } catch (error) {
              throw new Error(`CSV 列「${names[j]}」：${errorToString(error)}`);
            }
          })
        ),
      };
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
      report() {
        progress?.(committed);
      },
    });
    if (!result.ok)
      return {
        ok: false,
        committed: saved.parse(read()).committed,
        total: rows.length,
        message: result.message,
        failedRow: result.failedIndex === null ? null : state.committed + result.failedIndex + 2,
      };
    return { ok: true, committed, total: rows.length };
  } catch (error) {
    return {
      ok: false,
      committed: saved.parse(read()).committed,
      total: rows.length,
      failedRow,
      message: errorToString(error),
    };
  }
}
