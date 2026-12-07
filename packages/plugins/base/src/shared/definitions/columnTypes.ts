import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { JsonValue, SemanticValueTypeValue } from '@app/schemas';

export const BASE_COLUMN_TYPE_IDS = [
  'text',
  'number',
  'date',
  'datetime',
  'checkbox',
  'select',
  'multi_select',
  'url',
  'status',
  'relation',
  'image',
  'assignee',
  'recurrence',
] as const;
export type BaseColumnTypeId = (typeof BASE_COLUMN_TYPE_IDS)[number];

/** 状态列也可选用 select 存储；新增显示方式不需要分配新的存储标识。 */
export type BaseStorageKind =
  | SemanticValueTypeValue
  | 'object_refs'
  | 'asset_refs'
  | 'actor'
  | 'schedule';
export type BaseValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** 选项名称与排序由调用方提供，同一种列类型可以同时用于多个字段。 */
export interface BaseColumnContext {
  readonly columnId: string;
  readonly label?: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

export interface BaseColumnTypeDefinition<Id extends BaseColumnTypeId = BaseColumnTypeId> {
  readonly id: Id;
  readonly storage: BaseStorageKind;
  readonly comparisons: readonly SemanticRecordCondition['kind'][];
  validate(value: JsonValue, column: BaseColumnContext): BaseValidationResult;
  sortKey(value: JsonValue, column: BaseColumnContext): string | number | null;
  displayText(value: JsonValue, column: BaseColumnContext): string;
  canConvertTo(target: BaseColumnTypeId): boolean;
}

/** 每个标识恰好登记一次，登记项的身份由键约束。 */
export type BaseColumnTypeRegistry = {
  readonly [Id in BaseColumnTypeId]: BaseColumnTypeDefinition<Id>;
};
