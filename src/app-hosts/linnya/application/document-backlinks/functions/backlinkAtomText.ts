import { InlineDocumentReferenceAttrsSchema, type JsonValue } from '@app/schemas';
import type { ReferenceJsonObject } from '@linnya/markdown-document-core/references';
import { readReferenceBlockLabel, type ReferenceRootSummary } from '@linnya/markdown-document-core/references';
import type { InlineAtomText } from '@linnya/markdown-document-core/reference-occurrences';

/** 读来源正文里其他引用指向的文档；不在同一项目或已删除时返回 null，不暴露它的名字。 */
export type VisibleDocumentTitle = (documentId: string) => string | null;

/**
 * “被引用”列表前后文里，行内节点显示成什么字。
 * 指向目标的引用显示成编辑器里的标签“文档 › 小节”（小节已不在时只写文档名）；其他引用写目标标题，看不到的写“文档”；
 * 行内公式写源码；文献编号等没有可读文字的节点不显示。界面语言此时未知，这里只用标题与正文里的字，不写状态说明。
 */
export function createBacklinkAtomText(target: {
  readonly documentId: string;
  readonly title: string;
  readonly roots: readonly ReferenceRootSummary[];
}, visibleTitle: VisibleDocumentTitle): InlineAtomText {
  return (node: ReferenceJsonObject) => {
    if (node.type === 'documentReference') {
      const attrs = InlineDocumentReferenceAttrsSchema.parse(node.attrs);
      if (attrs.documentId !== target.documentId) return visibleTitle(attrs.documentId) ?? '文档';
      const block = attrs.blockId ? readReferenceBlockLabel(target.roots, attrs.blockId, target.title) : null;
      return block ? `${target.title} › ${block}` : target.title;
    }
    if (node.type === 'inlineLatex') {
      const attrs: JsonValue | undefined = node.attrs;
      return typeof attrs === 'object' && attrs !== null && !Array.isArray(attrs) && typeof attrs.latexSource === 'string' ? attrs.latexSource : '';
    }
    return '';
  };
}
