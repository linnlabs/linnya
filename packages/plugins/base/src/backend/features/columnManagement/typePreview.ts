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
export function typePreview(
  fields: SemanticFieldPort,
  field: SemanticFieldDefinition,
  col: BaseColumn,
  type: BaseColumnTypeId,
  revision: number
): BaseColumnPreview {
  if (presentedType(col, field) === type)
    throw new ColumnFailure('invalid_definition', '该列已经是这个类型。');
  const storage = baseColumnTypes[type].storage;
  if (storage !== field.valueType)
    return { ...fields.previewType(field.id, storage), expectedLayoutRevision: revision, type };
  // 状态与单选共用存储。只有本表的呈现改变，无须让 Core 重写相同类型的整列值。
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
