import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { BaseColumnOptionInput } from '../../definitions/taskColumns';

/**
 * 待分诊只在本表生效。同一字段在别的表改了类别后，旧标记不再生效。
 * 界面草稿的选项可能还没有 ID（新加的），没有 ID 的不会是待分诊。
 */
export function toTaskOptions<
  T extends { readonly category?: SemanticSelectOption['category'] | 'triage'; readonly id?: string },
>(
  options: readonly T[],
  unclaimableOptionIds: readonly string[] = []
): (Omit<T, 'category'> & {
  readonly category?: SemanticSelectOption['category'] | 'triage';
})[] {
  const marked = new Set(unclaimableOptionIds);
  return options.map(option =>
    option.category === 'todo' && option.id !== undefined && marked.has(option.id)
      ? { ...option, category: 'triage' as const }
      : option
  );
}

export type StoredTaskOption<T extends BaseColumnOptionInput> = Omit<T, 'category'> & {
  readonly category?: SemanticSelectOption['category'];
};

/** 新选项的 ID 由字段端口按输入顺序分配。仅改名、改色时，省略类别表示保留原标记。 */
export function toStoredTaskOptions<T extends BaseColumnOptionInput>(
  input: readonly T[],
  previous: readonly string[] = []
): {
  readonly options: readonly StoredTaskOption<T>[];
  unclaimableOptionIds(saved: readonly SemanticSelectOption[]): string[];
} {
  const marked = new Set(previous);
  const options = input.map(option => ({
    ...option,
    category: option.category === 'triage' ? ('todo' as const) : option.category,
  })) as readonly StoredTaskOption<T>[];
  function unclaimableOptionIds(saved: readonly SemanticSelectOption[]) {
    return saved.flatMap(({ id, category }, i) =>
      category === 'todo' &&
      (input[i].category === 'triage' || (input[i].category === undefined && marked.has(id)))
        ? [id]
        : []
    );
  }
  return { options, unclaimableOptionIds };
}
