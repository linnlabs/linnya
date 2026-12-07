import type {
  BaseColumnTypeDefinition,
  BaseStorageKind,
} from '../../../../shared/definitions/columnTypes';
const empty = ['empty', 'not_empty'] as const;
const text = [...empty, 'equals', 'not_equals', 'contains', 'not_contains'] as const;
const ordered = [...empty, 'equals', 'not_equals', 'gt', 'lt', 'between'] as const;
const comparisons = {
  text,
  url: text,
  number: ordered,
  date: ordered,
  datetime: ordered,
  checkbox: [...empty, 'checked', 'equals'],
  select: [...empty, 'equals', 'any_of', 'none_of'],
  multi_select: [...empty, 'any_of', 'none_of'],
  object_refs: [...empty, 'references'],
  actor: [...empty, 'actor_is'],
  asset_refs: empty,
  schedule: [...empty, 'lt', 'gt', 'due'],
} satisfies Record<BaseStorageKind, BaseColumnTypeDefinition['comparisons']>;
export function storageComparisons(
  storage: BaseStorageKind
): BaseColumnTypeDefinition['comparisons'] {
  return comparisons[storage];
}
