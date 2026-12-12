import { createHash } from 'node:crypto';
import type { SemanticFieldPort, SemanticFieldDefinition } from '@plugin/backend/semanticFields';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import type { BaseColumnPreview } from '../../../shared/definitions/columnOperations';
import type { BaseColumn } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { presentedType } from './projection';

export class ColumnFailure extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
export function stale(): never {
  throw new ColumnFailure('preview_stale', '列设置或内容已更改，请重新预览后再确认。');
}
/**
 * 自动编号的号码只由 Core 在新增行时分配：既不能把编号改成别的类型（会丢掉水位和撤回删除时的原号），
 * 也不能把已有的数字改成编号（Core 没有接管已有值的入口，人填的数会和系统号撞）。
 */
export function assertRetypable(
  col: BaseColumn,
  field: Pick<SemanticFieldDefinition, 'valueType' | 'generated'>,
  type: BaseColumnTypeId
) {
  if (presentedType(col, field) === 'autonumber' || type === 'autonumber')
    throw new ColumnFailure(
      'invalid_definition',
      '自动编号由系统分配，不能改成其他类型；要编号请新建一列自动编号。'
    );
}
export function typePreview(
  fields: SemanticFieldPort,
  field: SemanticFieldDefinition,
  col: BaseColumn,
  type: BaseColumnTypeId,
  revision: number
): BaseColumnPreview {
  if (presentedType(col, field) === type)
    throw new ColumnFailure('invalid_definition', '该列已经是这个类型。');
  assertRetypable(col, field, type);
  const storage = baseColumnTypes[type].storage;
  if (storage !== field.valueType)
    return { ...fields.previewType(field.id, storage), expectedLayoutRevision: revision, type };
  // 同存储的显示类型（状态与单选、数字与货币等）只改本表的呈现，无须让 Core 重写整列值。
  // 新写入才有的约束（邮箱格式、评分范围）不追溯旧值，旧值按存储原样显示。
  const impactKey = createHash('sha256')
    .update(JSON.stringify([field, col, type, revision]))
    .digest('hex');
  return {
    type,
    expectedLayoutRevision: revision,
    affected: 0,
    cleared: 0,
    samples: [],
    definitionRevision: revision,
    impactKey,
  };
}
