import type { DocumentReferenceReturn } from '../store/referenceReturnStore';

/**
 * 来源正文里的那一处：引用按 referenceId 找那个行内节点；“可能提及”按名字在根块里数第几处
 * （与 Backend 列表同一个计数规则，见 markdown-document-core 的 reference-occurrences）。
 */
export type DocumentOccurrenceHit =
  | { readonly kind: 'reference'; readonly referenceId: string }
  | { readonly kind: 'mention'; readonly phrase: string; readonly ordinal: number };

/** 从“被引用”列表跳到来源文档里的某一处。 */
export interface DocumentOccurrenceJump {
  readonly projectId: string;
  readonly document: { readonly documentId: string; readonly title: string | null; readonly nodeType: string };
  /** 来源里的根块；非 Markdown 来源（如画布）没有正文位置，只打开文档。 */
  readonly blockId: string | null;
  /** Agent 待接受修订里的引用不在正文里，只能定位到那一块，此时为 null。 */
  readonly hit: DocumentOccurrenceHit | null;
  /** 打开列表的那篇文档：跳过去后底部给“回到它”。 */
  readonly returnTo: DocumentReferenceReturn['source'] | null;
}
