import type { MarkdownDocJson } from '../../normalization/runtime';

/**
 * 恢复历史版本时用：评论不是内容的一部分，旧版只提供正文，批注用现在的。
 * 段落在旧版里没有的批注不在这里处理，保存时随“段落没了”一起转存。
 */
export function carryCurrentAnnotations(restored: MarkdownDocJson, current: MarkdownDocJson): MarkdownDocJson {
  const annotationsByBlock = new Map(current.content.map(root => [root.attrs?.id, root.attrs?.annotations]));
  return {
    ...restored,
    content: restored.content.map(root => ({
      ...root, attrs: { ...root.attrs, annotations: annotationsByBlock.get(root.attrs?.id) ?? [] },
    })),
  };
}
