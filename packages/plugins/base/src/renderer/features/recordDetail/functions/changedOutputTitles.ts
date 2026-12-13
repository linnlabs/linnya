import type { BaseWindowRow } from '@plugin/base/shared';
import {
  parseRelationValue,
  splitRelationPresentationItems,
  type BaseGridColumn,
} from '../../grid';

/**
 * 从这条记录的关系列里取出各文档的显示标题（文档 ID → 标题）。
 * 标题来源和详情里的产出字段完全一致：宿主按关系目标顺序算出的显示文字，
 * 所以只在目标数与显示项数一致时按位置对应；对不上（标题里带顿号等）就不猜，宁可缺名也不张冠李戴。
 */
export function resolveRelationDocumentTitles(
  record: BaseWindowRow,
  columns: readonly BaseGridColumn[]
): ReadonlyMap<string, string> {
  const titles = new Map<string, string>();
  for (const column of columns) {
    if (column.type !== 'relation') continue;
    const parsed = parseRelationValue(record.cells[column.id]);
    if (!parsed || parsed.targets.length === 0) continue;
    const chips = splitRelationPresentationItems(
      record.presentation?.[column.id]?.text,
      parsed.targets
    );
    if (chips.length !== parsed.targets.length) continue;
    parsed.targets.forEach((target, index) => {
      if (target.kind === 'document' && !titles.has(target.id)) titles.set(target.id, chips[index].label);
    });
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
