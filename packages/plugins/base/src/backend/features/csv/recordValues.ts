import { scanRecords } from '../rowWindow/scanRecords';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { semanticNameKey } from '@app/schemas/semantic-field-values';
import { parseSemanticCheckbox, parseSemanticNumber } from '@app/schemas';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
import { titleField, recordTitle } from '../rowWindow/relationTitles';
import { acceptsRelationTable, relationTables } from '../rowWindow/relationCandidates';
import { readLayout } from '../baseDocument/content';
import type { BaseColumn } from '../baseDocument/layout';
import { columnContext } from '../baseDocument/columns';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { baseColumnTypes } from '../columnTypes';
import type { BaseCsvPercentReading } from '../../../shared/definitions/csv';
import { parsePercentText } from '../../../shared/features/displayColumns/displayValues';

function relationIndex(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  tag: string | undefined
) {
  const index = new Map<string, string | null>();
  for (const table of relationTables(db, project)) {
    const layout = readLayout(db, table.id);
    // 不限目标的关系列按全部表的标题找；同名记录在不同表时视为不唯一。
    if (tag && !acceptsRelationTable(layout, tag)) continue;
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
const relationLabel = z.union([
  z.string(),
  z.strictObject({ documentType: z.string().min(1), title: z.string() }),
  z.strictObject({ unavailable: z.string(), title: z.string() }),
]);
export const csvOptionLabels = (type: 'select' | 'multi_select', raw: string): string[] =>
  type === 'multi_select' && raw.startsWith('[')
    ? z.array(z.string()).parse(JSON.parse(raw))
    : [raw];
export function csvDecoder(
  db: PluginSqliteDatabasePort,
  project: string,
  access: BaseRecordAccess
) {
  const documentTitles = new Map<string, Map<string, string | null>>();
  function resolveDocument(nodeType: string, name: string) {
    let index = documentTitles.get(nodeType);
    if (!index) {
      index = new Map();
      for (const id of listWorkspaceDocumentIds(db, { projectId: project, nodeType })) {
        const node = readWorkspaceDocumentIdentity(db, id);
        if (node) index.set(node.name, index.has(node.name) ? null : id);
      }
      documentTitles.set(nodeType, index);
    }
    const id = index.get(name);
    if (!id) throw new Error(`文档标题“${name}”不唯一或不存在。`);
    return { kind: 'document' as const, id };
  }
  const relations = new Map<string | undefined, Map<string, string | null>>();
  /** `percent` 是这一 CSV 列里不带 % 的数怎么读；没指定时按存储的小数，只有续传升级前的导入会走到。 */
  return (col: BaseColumn, raw: string, percent: BaseCsvPercentReading = 'fraction') => {
    if (raw === '') return null;
    const ctx = columnContext(access, col);
    const option = (name: string) => {
      const key = semanticNameKey(name);
      const found = ctx.options.filter(o => semanticNameKey(o.label) === key);
      if (found.length !== 1) throw new Error(`选项名称“${name}”不唯一或不存在。`);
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
      case 'percent':
        // 认不出的原样交给列校验，说明里写清该怎么写。
        value = parsePercentText(raw, percent) ?? raw;
        break;
      case 'select':
      case 'status':
        value = option(raw);
        break;
      case 'multi_select':
        value = csvOptionLabels('multi_select', raw).map(option);
        break;
      case 'assignee':
        // 名称原样交给列校验，结构化的值导出时就是 JSON。
        value = raw.startsWith('{') ? JSON.parse(raw) : raw;
        break;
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
          targets: (raw.startsWith('[')
            ? z.array(relationLabel).parse(JSON.parse(raw))
            : [raw]
          ).map(name => {
            if (typeof name !== 'string') {
              if ('unavailable' in name) throw new Error(`关联目标“${name.title}”不可用。`);
              return resolveDocument(name.documentType, name.title);
            }
            const id = index.get(name);
            if (!id) throw new Error(`目标标题“${name}”不唯一或不存在。`);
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
