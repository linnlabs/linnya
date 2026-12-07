import { parseSemanticCheckbox, parseSemanticNumber } from '@app/schemas';
import type {
  SemanticRecordPort,
  SemanticRecordQuery,
  SemanticRecordCursor,
} from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
import { titleField, recordTitle } from '../rowWindow/relationTitles';
import { relationTables } from '../rowWindow/relationCandidates';
import { readLayout } from '../baseDocument/content';
import type { BaseColumn } from '../baseDocument/layout';
import { columnContext } from '../baseDocument/columns';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { baseColumnTypes } from '../columnTypes';

export function* scanRecords(
  records: SemanticRecordPort,
  query: SemanticRecordQuery,
  fieldIds: readonly string[]
) {
  let cursor: SemanticRecordCursor | null = null;
  do {
    const page = records.readWindow({
      query,
      fieldIds,
      limit: 256,
      start: cursor ? { kind: 'after', cursor } : undefined,
    });
    if (page.kind !== 'page') throw new Error('读取 CSV 窗口时数据已变化。');
    yield* page.rows;
    cursor = page.hasNext ? page.last : null;
  } while (cursor);
}
function relationIndex(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  tag: string | undefined
) {
  const index = new Map<string, string | null>();
  for (const table of relationTables(db, project)) {
    const layout = readLayout(db, table.id);
    if (!tag || !(layout.tableTagId === tag || layout.columns.some(c => c.tagId === tag))) continue;
    const field = titleField(layout.columns);
    if (!field) continue;
    for (const row of scanRecords(records, { containerId: table.id, sort: { kind: 'manual' } }, [
      field,
    ])) {
      const label = recordTitle(row, field);
      if (label) index.set(label, index.has(label) ? null : row.id);
    }
  }
  return index;
}
const labels = (raw: string): string[] =>
  raw.startsWith('[') ? z.array(z.string()).parse(JSON.parse(raw)) : [raw];
export function csvDecoder(
  db: PluginSqliteDatabasePort,
  project: string,
  access: BaseRecordAccess
) {
  const relations = new Map<string | undefined, Map<string, string | null>>();
  return (col: BaseColumn, raw: string) => {
    if (raw === '') return null;
    const ctx = columnContext(access, col);
    const option = (name: string) => {
      const found = ctx.options.filter(o => o.label === name);
      if (found.length !== 1) throw new Error(`选项名称不唯一或不存在：${name}`);
      return found[0].id;
    };
    let value: unknown = raw;
    switch (col.type) {
      case 'number':
        value = parseSemanticNumber(raw);
        break;
      case 'checkbox':
        value = parseSemanticCheckbox(raw);
        break;
      case 'select':
      case 'status':
        value = option(raw);
        break;
      case 'multi_select':
        value = labels(raw).map(option);
        break;
      case 'assignee':
      case 'recurrence':
        value = JSON.parse(raw);
        break;
      case 'relation': {
        const index =
          relations.get(col.targetTagId) ??
          relationIndex(db, project, access.records, col.targetTagId);
        relations.set(col.targetTagId, index);
        value = {
          kind: 'relation',
          targets: labels(raw).map(name => {
            const id = index.get(name);
            if (!id) throw new Error(`目标标题不唯一或不存在：${name}`);
            return { kind: 'record', id };
          }),
        };
        break;
      }
    }
    const result = baseColumnTypes[col.type].parse(value, ctx);
    if (!result.ok) throw new Error(result.message);
    return result.value;
  };
}
