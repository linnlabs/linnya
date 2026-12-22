import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordQuery,
} from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type {
  BaseGenerationScope,
  BaseGenerationItem,
  BaseGenerationTarget,
  BaseStalePage,
} from '../../../shared/definitions/generation';
import { readLayout } from '../baseDocument/content';
import { requireColumn, viewProjection } from '../baseDocument/columns';
import { compileRecordQuery } from '../recordQuery';
import { checkSettings } from './settings';
import { generationInputs } from './inputs';

type Target = BaseGenerationTarget & { viewId?: string };
function inspect(db: PluginSqliteDatabasePort, project: string, target: Target) {
  const layout = readLayout(db, target.containerId);
  const column = requireColumn(layout, target.columnId);
  const config = column.generation;
  if (!config) throw new Error('此列没有生成设置。');
  checkSettings(db, project, layout, target.columnId, config.settings);
  const view = target.viewId ? viewProjection(layout, target.viewId).view : undefined;
  const query = compileRecordQuery(
    layout,
    target.containerId,
    view?.order.sorts ?? [],
    atQueryTime(view?.filter)
  );
  const settings = config.settings;
  const fields = [
    ...new Set([
      ...settings.inputColumnIds,
      target.columnId,
      ...(settings.kind === 'image' && settings.referenceColumnId
        ? [settings.referenceColumnId]
        : []),
    ]),
  ];
  return { column, config, query, fields, columns: layout.columns };
}
function* windowRows(
  port: SemanticRecordPort,
  query: SemanticRecordQuery,
  fields: string[],
  offset = 0
) {
  const first = port.locate(query, offset);
  if (first.kind !== 'located') throw new Error('生成范围的查询已失效。');
  if (!first.cursor) return;
  let start: { kind: 'at' | 'after'; cursor: typeof first.cursor } = {
    kind: 'at',
    cursor: first.cursor,
  };
  for (;;) {
    const page = port.readWindow({ query, fieldIds: fields, start, limit: 128 });
    if (page.kind !== 'page') throw new Error('视图发生变化，请重新读取生成范围。');
    yield* page.rows;
    if (!page.hasNext || !page.last) return;
    start = { kind: 'after', cursor: page.last };
  }
}
export function readStale(
  db: PluginSqliteDatabasePort,
  project: string,
  port: SemanticRecordPort,
  target: Target & ({ offset: number; limit: number } | { rowIds: readonly string[] })
): BaseStalePage {
  return db
    .transaction(() => {
      const { config, query, fields, columns } = inspect(db, project, target);
      const rows: BaseStalePage['rows'][number][] = [];
      let scanned = 0;
      const candidates = 'rowIds' in target
        ? port.readRows(target.containerId, port.orderRowIds(query, target.rowIds), fields)
        : windowRows(port, query, fields, target.offset);
      for (const row of candidates) {
        if ('limit' in target && scanned === target.limit)
          return { rows, nextOffset: target.offset + scanned };
        scanned++;
        const source = port.readCellSource(row.id, target.columnId);
        if (source?.kind !== 'generation') continue;
        const inputsChanged =
            source.inputRevision !== generationInputs(port, row, config.settings, columns).revision,
          settingsChanged = source.settingsRevision !== config.revision;
        if (inputsChanged || settingsChanged)
          rows.push({ rowId: row.id, inputsChanged, settingsChanged });
      }
      return { rows, nextOffset: null };
    })
    .deferred();
}
export function planGeneration(
  db: PluginSqliteDatabasePort,
  project: string,
  port: SemanticRecordPort,
  target: Target & { scope: BaseGenerationScope }
) {
  return db
    .transaction(() => {
      const { column, config, query, fields, columns } = inspect(db, project, target);
      const { scope } = target;
      const items = new Map<
        string,
        {
          revision: number;
          inputs: ReturnType<typeof generationInputs>;
          originalSource: ReturnType<SemanticRecordPort['readCellSource']>;
        }
      >();
      const skipped = new Map<string, Extract<BaseGenerationItem, { state: 'skipped' }>>();
      function consider(row: SemanticRecord) {
        const source = port.readCellSource(row.id, target.columnId);
        const existing = row.values[target.columnId];
        if (
          scope.kind !== 'regenerateCell' &&
          source?.kind !== 'generation' &&
          (source || existing !== undefined)
        ) {
          if (scope.kind !== 'stale' && scope.kind !== 'empty')
            skipped.set(row.id, { id: row.id, state: 'skipped', reason: 'manual_value' });
          return;
        }
        if (scope.kind === 'empty' && existing !== undefined) return;
        const inputs = generationInputs(port, row, config.settings, columns);
        if (
          scope.kind === 'stale' &&
          (source?.kind !== 'generation' ||
            (source.settingsRevision === config.revision &&
              source.inputRevision === inputs.revision))
        )
          return;
        items.set(row.id, { revision: row.revision, inputs, originalSource: source });
        if (items.size > 500) throw new Error('每次最多生成 500 条记录，请减少选中的记录或筛选当前视图。');
      }
      if (scope.kind === 'selected' || scope.kind === 'regenerateCell') {
        for (const id of scope.kind === 'selected' ? scope.rowIds : [scope.rowId]) {
          const row = port.read(id);
          if (!row || row.containerId !== target.containerId || row.inTrash)
            skipped.set(id, { id, state: 'skipped', reason: 'row_unavailable' });
          else consider(row);
        }
      } else {
        for (const row of windowRows(port, query, fields)) {
          consider(row);
          if (
            scope.kind === 'sample' &&
            items.size >= (scope.limit ?? (config.settings.kind === 'text' ? 5 : 3))
          )
            break;
        }
      }
      return { column, config, items, skipped };
    })
    .deferred();
}
