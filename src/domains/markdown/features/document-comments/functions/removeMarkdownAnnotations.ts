import type { MarkdownDocJson } from '../../normalization/runtime';

/** 复制文档时用：评论是对原来那份文档的讨论，副本从没有评论开始。 */
export function removeMarkdownAnnotations(document: MarkdownDocJson): MarkdownDocJson {
  return {
    ...document,
    content: document.content.map(root => Array.isArray(root.attrs?.annotations) && root.attrs.annotations.length > 0
      ? { ...root, attrs: { ...root.attrs, annotations: [] } }
      : root),
  };
}
