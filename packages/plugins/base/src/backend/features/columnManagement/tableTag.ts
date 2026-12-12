import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseLayout } from '../baseDocument/layout';
import { ColumnFailure } from './typePreview';

/** 旧表可能有多个字段标签。只有归属唯一时才能据此解释“这张表”。 */
export function tableTag(
  db: PluginSqliteDatabasePort,
  layout: BaseLayout,
  explicit?: string,
  scope: 'table' | 'new-column' = 'table'
) {
  const candidates = layout.tableTagId
    ? [layout.tableTagId]
    : layout.columns.flatMap(col => (col.tagId ? [col.tagId] : []));
  const tags = readSemanticTagNames(db, [
    ...new Set(explicit ? [...candidates, explicit] : candidates),
  ]);
  const resolved = new Set(
    candidates.flatMap(id => {
      const tag = tags.get(id);
      return tag ? [tag.id] : [];
    })
  );
  const id = explicit ? tags.get(explicit)?.id : resolved.size === 1 ? [...resolved][0] : undefined;
  if (!id || ((layout.tableTagId || scope === 'table') && !resolved.has(id)))
    throw new ColumnFailure('invalid_tag', '无法确定活动的表标签。旧表建列可指定已有标签 ID。');
  return id;
}
