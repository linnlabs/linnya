import { setImmediate } from 'node:timers/promises';
import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { listProjectAssetOriginalNames } from '@plugin/backend/projectReadRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { compileRecordQuery } from '../recordQuery';
import { viewProjection } from '../baseDocument/columns';
import { relationTitles } from '../rowWindow/relationTitles';
import type { SemanticRecordCursor } from '@plugin/backend/semanticRecords';
import { csvLine } from './delimitedText';
import { baseColumnTypes } from '../columnTypes';
import { fileLinkPath } from '../../../shared/features/fileLinks/fileLinkPaths';
export function openCsvExport(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  viewId?: string,
  signal?: AbortSignal
) {
  signal?.throwIfAborted();
  const { records } = runtime.access;
  const missing = new Set<string>();
  let count = 0;
  const { names, columns, query, revision } = db
    .transaction(() => {
      const layout = runtime.layoutFor(table);
      const { columns, view } = viewProjection(layout, viewId);
      if (!columns.length) throw new Error('此视图暂无可导出的列。');
      return {
        names: columns.map(c => c.label ?? c.columnId),
        columns,
        revision: layout.revision,
        query: compileRecordQuery(
          layout,
          table,
          view?.order.sorts ?? [],
          atQueryTime(view?.filter)
        ),
      };
    })
    .deferred();
  const fieldIds = columns.map(c => c.columnId);

  // 查询游标只保护来源表。按实际读到的关联表记录版本，避免为每一行长期留存标题。
  const tables = new Map<string, { data: number; layout: number }>();
  const documents = new Map<string, string>();
  const changed = () => new Error('关联目标在导出期间已更改，请重新导出。');
  function checkTable(containerId: string) {
    const first = records.locate({ containerId, sort: { kind: 'manual' } }, 0);
    if (first.kind !== 'located') throw changed();
    const data = first.version.dataRevision;
    const layout = runtime.layoutFor(containerId).revision;
    const previous = tables.get(containerId);
    if (previous && (previous.data !== data || previous.layout !== layout)) throw changed();
    if (!previous) tables.set(containerId, { data, layout });
  }

  let after: SemanticRecordCursor | null = null;
  // 每页使用同一版查询游标。写入发生后发出的新水位会使旧游标失效，避免导出混合版本。
  const pageFor = db.transaction(() => {
    if (runtime.layoutFor(table).revision !== revision) throw new Error('视图已更改，请重新导出。');
    const page = records.readWindow({
      query,
      fieldIds,
      limit: 256,
      start: after ? { kind: 'after', cursor: after } : undefined,
    });
    if (page.kind !== 'page') throw new Error('表格在导出期间已更改，请重新导出。');
    const title = relationTitles(db, records, {
      onRecordContainer: page.hasNext || after ? checkTable : undefined,
      untitled: identity => identity,
    });
    const assetIds = new Set<string>();
    const values = page.rows.map(row =>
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
        // 标量按列类型写文字：百分比写成 25%、自动编号带前缀，其余写存储原值。
        if (typeof value !== 'object')
          return baseColumnTypes[c.type].csvText(value, { columnId: c.columnId, options: [], settings: c.settings });
        if (!('kind' in value)) return JSON.stringify(value.map(option));
        if (value.kind === 'relation')
          return JSON.stringify(
            records.readTargets(row.id, c.columnId).map(edge => {
              // 文档与记录可能同名。CSV 只保留名称和对象种类，不能把文档重新接到同名行上。
              if (edge.state !== 'active') return { unavailable: edge.state, title: title(edge) };
              if (edge.target.kind === 'record') return title(edge);
              const node = readWorkspaceDocumentIdentity(db, edge.target.id);
              if (!node) throw new Error('无法读取关系文档的标题。');
              const previous = documents.get(edge.target.id);
              if (previous !== undefined && previous !== node.name) throw changed();
              if (page.hasNext) documents.set(edge.target.id, node.name);
              return { documentType: node.nodeType, title: node.name };
            })
          );
        // 文件列写完整路径，一行一个，导回时按同样格式读；文件本身不随表导出。
        if (value.kind === 'files') return value.locators.map(fileLinkPath).join('\n');
        if (value.kind === 'assets') {
          for (const id of value.assetIds) assetIds.add(id);
          return { assets: value.assetIds };
        }
        return JSON.stringify(value);
      })
    );
    // 末页仍须核对只在前几页出现的目标。核对与读末页共用一个短事务，不跨页占用读锁。
    if (!page.hasNext && after) {
      for (const id of tables.keys()) checkTable(id);
      for (const [id, name] of documents) {
        if (readWorkspaceDocumentIdentity(db, id)?.name !== name) throw changed();
      }
    }
    // 每页解析一次资产名，随页释放行值。
    const filenames = assetIds.size
      ? listProjectAssetOriginalNames(runtime.projectId, [...assetIds])
      : {};
    for (const id of assetIds) if (filenames[id] === undefined) missing.add(id);
    const text = values
      .map(row =>
        csvLine(
          row.map(value =>
            typeof value === 'string'
              ? value
              : JSON.stringify(value.assets.flatMap(id => filenames[id] ?? []))
          )
        )
      )
      .join('');
    return { text, count: values.length, next: page.hasNext ? page.last : null };
  }).deferred;
  async function* chunks(): AsyncGenerator<Uint8Array, void> {
    yield Buffer.from('\uFEFF' + csvLine(names));
    do {
      signal?.throwIfAborted();
      const page = pageFor();
      count += page.count;
      after = page.next;
      if (page.count) yield Buffer.from(page.text);
      if (after) await setImmediate();
    } while (after);
    signal?.throwIfAborted();
  }
  return {
    chunks: chunks(),
    get count() {
      return count;
    },
    get unresolvedAssetIds() {
      return [...missing];
    },
  };
}
