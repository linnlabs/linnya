import {
  compileRecordWhere,
  foldRecordText,
  recordOperand,
  validateRecordCondition,
  recordGroupField,
  validateRecordGroupKey,
  type RecordQueryFields,
  type SemanticRecordCondition,
  type SemanticRecordSelection,
  type SemanticRecordGroupKey,
  invalidRecordQuery,
} from '@app/schemas/semantic-field-values';
import { recordFieldVisible, scalarKey } from './fieldOrder';
import type { RecordSqlValue } from '../../../features/records/functions/recordSeek';

export interface Predicate {
  membership?: string;
  sql: string;
  params: RecordSqlValue[];
}
const path = (id: string) => `$.${JSON.stringify(id)}`;
const valueSource = (row: string, kindSql = "'record'") =>
  `FROM semantic_object_values v WHERE v.object_kind=${kindSql} AND v.object_id=${row}`;
export function recordPredicate(
  field: RecordQueryFields,
  row: string,
  t: SemanticRecordCondition,
  kindSql = "'record'",
): Predicate {
  const def = field(t.fieldId);
  validateRecordCondition(def, t);
  const visible = recordFieldVisible(row, kindSql);
  if (t.kind === 'references')
    return {
      sql: `(${visible} AND ${row} IN (SELECT source_id FROM semantic_relations WHERE target_kind=? AND target_id=? AND field_id=? AND source_kind=${kindSql}))`,
      params: [t.fieldId, t.target.kind, t.target.id, t.fieldId],
    };
  const raw = '(v.property_values ->> ?)';
  const key = scalarKey(def.valueType, raw);
  const args: RecordSqlValue[] = [t.fieldId, path(t.fieldId)];
  let comparison: string;
  switch (t.kind) {
    case 'due':
      comparison = `${key} <= ?`;
      args.push(t.asOf);
      break;
    case 'checked':
      comparison = `coalesce(${raw},0)=?`;
      args.push(Number(t.value));
      break;
    case 'empty':
    case 'not_empty':
      // 引用格在 JSON 中存 null 占位；只有路径本身不存在才是空格。
      comparison = `json_type(v.property_values,?) IS ${t.kind === 'empty' ? '' : 'NOT '}NULL`;
      break;
    case 'actor_is':
      comparison = `json_extract(${raw},'$.actor.kind')=?`;
      args.push(t.actor.kind);
      if ('id' in t.actor) {
        comparison += ` AND json_extract(${raw},'$.actor.id')=?`;
        args.push(path(t.fieldId), t.actor.id);
      }
      break;
    case 'any_of':
    case 'none_of': {
      const neg = t.kind === 'none_of';
      comparison =
        def.valueType === 'multi_select'
          ? `${neg ? 'NOT ' : ''}EXISTS (SELECT 1 FROM json_each(v.property_values,?) choice WHERE choice.value IN (SELECT value FROM json_each(?)))`
          : `coalesce(${raw} IN (SELECT value FROM json_each(?)),0)=${neg ? 0 : 1}`;
      args.push(JSON.stringify(t.optionIds));
      break;
    }
    case 'contains':
    case 'not_contains':
      comparison = def.valueType === 'file_links'
        ? `EXISTS (SELECT 1 FROM json_each(${raw},'$.locators') file WHERE instr(semantic_file_name(file.value),?) > 0)`
        : `coalesce(instr(${key},?),0) ${t.kind === 'contains' ? '>' : '='} 0`;
      args.push(foldRecordText(t.value));
      break;
    case 'between':
      comparison = `${key} BETWEEN ? AND ?`;
      args.push(recordOperand(def, t.min), recordOperand(def, t.max));
      break;
    default: {
      const operator = { equals: '=', not_equals: 'IS NOT', gt: '>', lt: '<' }[t.kind];
      comparison = `${key} ${operator} ?`;
      args.push(recordOperand(def, t.value));
      break;
    }
  }
  return {
    sql: `(${visible} AND EXISTS (SELECT 1 ${valueSource(row,kindSql)} AND ${comparison}))`,
    params: args,
  };
}

export function groupExpression(field: RecordQueryFields, row: string, id: string): Predicate {
  return visibleCell(row, id, cell => scalarKey(recordGroupField(field(id)).valueType, cell));
}
/** 文字组键已折叠大小写，不能直接显示；组名取格里的原文。 */
export function groupTextExpression(row: string, id: string): Predicate {
  return visibleCell(row, id, cell => cell);
}
function visibleCell(row: string, id: string, project: (cell: string) => string): Predicate {
  const cell = `(SELECT v.property_values ->> ? ${valueSource(row)})`;
  return {
    sql: `CASE WHEN ${recordFieldVisible(row)} THEN ${project(cell)} END`,
    params: [id, path(id)],
  };
}
export function objectFilters(where: SemanticRecordSelection['where'], field: RecordQueryFields, row:string, kindSql = "'record'") {
  return compileRecordWhere(
    where,
    t => recordPredicate(field, row, t, kindSql),
    (kind, parts) => ({
      sql: parts.length
        ? `(${parts.map(p => p.sql).join(kind === 'all' ? ' AND ' : ' OR ')})`
        : kind === 'all'
          ? '1'
          : '0',
      params: parts.flatMap(p => p.params),
    })
  );
}

export function recordFilters(
  query: SemanticRecordSelection,
  field: RecordQueryFields,
  row: string,
  relationFilter: (id:string,key:SemanticRecordGroupKey)=>Predicate
): Predicate {
  const filter = objectFilters(query.where, field, row);
  const group = query.group;
  if (!group) return filter;
  const def = field(group.fieldId);
  validateRecordGroupKey(def, group.key);
  if (def.valueType === 'object_refs') {
    const relation = relationFilter(group.fieldId,group.key);
    return {...relation,sql:`(${filter.sql}) AND (${relation.sql})`,params:[...filter.params,...relation.params]};
  }
  if (typeof group.key === 'object' && group.key !== null) return invalidRecordQuery('标量分组需要标量键');
  const raw = groupExpression(field, row, group.fieldId);
  const multi = def.valueType === 'multi_select' && group.key !== null;
  const test =
    group.key === null
      ? `(${raw.sql}) IS NULL`
      : multi
        ? `EXISTS (SELECT 1 FROM json_each(${raw.sql}) WHERE value=?)`
        : `(${raw.sql}) IS ?`;
  return {
    sql: `${filter.sql} AND ${test}`,
    params: [
      ...filter.params,
      ...raw.params,
      ...(group.key === null
        ? []
        : [typeof group.key === 'boolean' ? Number(group.key) : group.key]),
    ],
  };
}
