import { setImmediate } from 'node:timers/promises';
import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { listProjectAssetOriginalNames } from '@plugin/backend/projectReadRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { compileRecordQuery } from '../recordQuery';
import { viewProjection } from '../baseDocument/columns';
import { relationTitles } from '../rowWindow/relationTitles';
import { scanRecords } from '../rowWindow/scanRecords';
import { csvLine } from './delimitedText';
export async function exportCsv(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  viewId?: string,
  signal?: AbortSignal
) {
  signal?.throwIfAborted();
  const { records } = runtime.access;
  const assetIds = new Set<string>();
  // 记录顺序、选项名和关系标题共用读快照；收集全部附件后按项目一次取回上传原名。
  const { names, rows } = db
    .transaction(() => {
      const layout = runtime.layoutFor(table),
        { columns, view } = viewProjection(layout, viewId);
      if (!columns.length) throw new Error('视图没有可导出的列。');
      const names = columns.map(c => c.label ?? c.columnId);
      const query = compileRecordQuery(
        layout,
        table,
        view?.order.sorts ?? [],
        atQueryTime(view?.filter)
      );
      const title = relationTitles(db, records);
      const rows = Array.from(
        scanRecords(
          records,
          query,
          columns.map(c => c.columnId)
        ),
        row =>
          columns.map(c => {
            const value = row.values[c.columnId];
            if (value === undefined) return '';
            const option = (id: string) => {
              const item = c.options?.find(o => o.id === id);
              if (!item) throw new Error(`列 ${c.label} 中的选项已失效。`);
              return item.name;
            };
            if ((c.type === 'select' || c.type === 'status') && typeof value === 'string')
              return option(value);
            if (typeof value !== 'object') return String(value);
            if (!('kind' in value)) return JSON.stringify(value.map(option));
            if (value.kind === 'relation')
              return JSON.stringify(
                records.readTargets(row.id, c.columnId).map(edge => {
                  const label = title(edge);
                  // 文档与记录可能同名。CSV 只保留名称和对象种类，不能把文档重新接到同名行上。
                  if (edge.state !== 'active') return { unavailable: edge.state, title: label };
                  if (edge.target.kind === 'record') return label;
                  const node = readWorkspaceDocumentIdentity(db, edge.target.id);
                  if (!node) throw new Error('无法读取关系文档的标题。');
                  return { documentType: node.nodeType, title: node.name };
                })
              );
            if (value.kind === 'assets') {
              for (const id of value.assetIds) assetIds.add(id);
              return { assets: value.assetIds };
            }
            return JSON.stringify(value);
          })
      );
      return { names, rows };
    })
    .deferred();
  await setImmediate();
  signal?.throwIfAborted();
  const filenames = assetIds.size
    ? listProjectAssetOriginalNames(runtime.projectId, [...assetIds])
    : {};
  const missing = [...assetIds].filter(id => filenames[id] === undefined);
  const text =
    '\uFEFF' +
    csvLine(names) +
    rows
      .map(row =>
        csvLine(
          row.map(v =>
            typeof v === 'string' ? v : JSON.stringify(v.assets.flatMap(id => filenames[id] ?? []))
          )
        )
      )
      .join('');
  return { text, count: rows.length, unresolvedAssetIds: missing };
}
