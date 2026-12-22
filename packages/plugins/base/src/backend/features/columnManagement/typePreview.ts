import type { BaseColumnRole } from '../../../shared/definitions/taskColumns';
import { createHash } from 'node:crypto';
import type {
  SemanticFieldPort,
  SemanticFieldDefinition,
  SemanticNumberToText,
} from '@plugin/backend/semanticFields';
import { isSystemColumn, type BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import type { BaseColumnPreview } from '../../../shared/definitions/columnOperations';
import type { BaseColumn } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { presentedType } from './projection';

export class ColumnFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly claimedCount?: number
  ) {
    super(message);
  }
}
export function stale(): never {
  throw new ColumnFailure('preview_stale', '列设置或内容已更改，请重新预览后再确认。');
}
/**
 * 系统列的值只由 Core 写入：既不能改成别的类型（会丢掉编号水位和系统维护），
 * 也不能把已有的列改成系统列（Core 没有接管已有值的入口，人填的数会和系统号撞）。
 */
export function assertRetypable(
  col: BaseColumn,
  field: Pick<SemanticFieldDefinition, 'valueType' | 'generated'>,
  type: BaseColumnTypeId
) {
  if (isSystemColumn(presentedType(col, field)) || isSystemColumn(type))
    throw new ColumnFailure(
      'invalid_definition',
      '系统列（自动编号、创建时间、修改时间、修改人）不可与其他类型互相转换。如需此类列，请新建。'
    );
}
/** 共享字段只有一份值。按发起表的当前显示改写，不能沿用切换显示之前的旧格式。 */
export function columnNumberToText(
  col: BaseColumn,
  field: SemanticFieldDefinition,
  target: BaseColumnTypeId
): SemanticNumberToText | undefined {
  if (target !== 'text') return;
  const source = presentedType(col, field);
  if (source !== 'currency' && source !== 'percent' && source !== 'rating') return;
  const settings = source === col.type ? col.settings : undefined;
  const context = { columnId: col.columnId, options: [], settings };
  return value => {
    // 给 Agent 的文字保留精度且可能使用币种代码，转文字要和网格及历史记录一致。
    const text = baseColumnTypes[source].storedLabel(value, context);
    if (text === undefined) throw new ColumnFailure('invalid_cell', '该值无法按当前列格式显示。');
    return text;
  };
}

export function typePreview(
  fields: SemanticFieldPort,
  field: SemanticFieldDefinition,
  col: BaseColumn,
  type: BaseColumnTypeId,
  revision: number,
  taskRole?: BaseColumnRole
): BaseColumnPreview {
  if (presentedType(col, field) === type && col.taskRole === taskRole)
    throw new ColumnFailure('invalid_definition', '此列已为所选类型。');
  assertRetypable(col, field, type);
  const storage = baseColumnTypes[type].storage;
  if (storage !== field.valueType)
    return {
      ...fields.previewType(field.id, storage, columnNumberToText(col, field, type)),
      expectedLayoutRevision: revision,
      type,
      ...(taskRole && { taskRole }),
    };
  // 同存储的显示类型（状态与单选、数字与货币等）只改本表的呈现，无须让 Core 重写整列值。
  // 新写入才有的约束（邮箱格式、评分范围）不追溯旧值，旧值按存储原样显示。
  const impactKey = createHash('sha256')
    .update(JSON.stringify([field, col, type, taskRole, revision]))
    .digest('hex');
  return {
    type,
    ...(taskRole && { taskRole }),
    expectedLayoutRevision: revision,
    affected: 0,
    cleared: 0,
    samples: [],
    definitionRevision: revision,
    impactKey,
  };
}
