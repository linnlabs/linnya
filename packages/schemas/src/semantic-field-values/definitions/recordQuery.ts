import type { StructuredSemanticValue, SemanticTarget } from './structuredSemanticValue';

export type SemanticRecordCondition = { readonly fieldId: string } & (
  | { readonly kind: 'equals'; readonly value: string | number | boolean }
  | { readonly kind: 'not_equals'; readonly value: string | number }
  | { readonly kind: 'checked'; readonly value: boolean }
  | { readonly kind: 'contains' | 'not_contains'; readonly value: string }
  | { readonly kind: 'gt' | 'lt'; readonly value: number | string }
  /** 查询发起方冻结本次截止时刻，翻页、定位和计数使用同一个 Unix 毫秒值。 */
  | { readonly kind: 'due'; readonly asOf: number }
  | { readonly kind: 'between'; readonly min: number | string; readonly max: number | string }
  | { readonly kind: 'empty' | 'not_empty' }
  | { readonly kind: 'any_of' | 'none_of'; readonly optionIds: readonly string[] }
  | { readonly kind: 'references'; readonly target: SemanticTarget }
  | {
      readonly kind: 'actor_is';
      readonly actor: Extract<StructuredSemanticValue, { kind: 'actor' }>['actor'];
    }
);

interface Group<T> {
  readonly kind: 'all' | 'any';
  readonly terms: readonly T[];
}
export type SemanticRecordWhere =
  | readonly SemanticRecordCondition[]
  | Group<SemanticRecordCondition | Group<SemanticRecordCondition>>;
export type RecordRelationGroupKey = SemanticTarget | { readonly kind:'unavailable' };
export type SemanticRecordGroupKey = string | number | boolean | null | RecordRelationGroupKey;
export interface SemanticRecordSelection {
  readonly containerId?: string;
  readonly where?: SemanticRecordWhere;
  readonly group?: { readonly fieldId: string; readonly key: SemanticRecordGroupKey };
}
export interface SemanticRecordSortField {
  readonly fieldId: string;
  readonly direction: 'asc' | 'desc';
}
export interface SemanticRecordQuery extends SemanticRecordSelection {
  readonly containerId: string;
  readonly sort:
    | { readonly kind: 'manual' }
    | ({ readonly kind: 'field' } & SemanticRecordSortField)
    | { readonly kind: 'fields'; readonly fields: readonly SemanticRecordSortField[] };
}
