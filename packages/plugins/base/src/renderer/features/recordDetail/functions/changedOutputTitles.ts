import type { BaseWindowRow } from '@plugin/base/shared';

/** 交付后可以调整关联顺序，记录与文档还可能同 ID，只按文档身份取当前标题。 */
export function resolveRelationDocumentTitles(
  presentation: BaseWindowRow['presentation']
): ReadonlyMap<string, string> {
  const titles = new Map<string, string>();
  for (const cell of Object.values(presentation ?? {})) {
    for (const item of cell.relationItems ?? []) {
      if (item.kind === 'document') titles.set(item.id, item.title);
    }
  }
  return titles;
}

/**
 * 按改过的文档 ID 取标题。只要有一份取不到名字就返回 null，调用方改用不带文档名的泛称，
 * 不拿 ID 或半截名单冒充文档名。
 */
export function titlesOfChangedOutputs(
  changedDocumentIds: readonly string[],
  titles: ReadonlyMap<string, string>
): readonly string[] | null {
  const names: string[] = [];
  for (const id of changedDocumentIds) {
    const title = titles.get(id);
    if (title === undefined) return null;
    names.push(title);
  }
  return names;
}
