import type { Component } from 'vue';
import type { DocumentReferenceCandidate, DocumentReferencePresentation } from '@app/schemas';
import type { ReferenceOutlineEntry } from '@linnya/markdown-document-core/references';

/**
 * 引用一节或一段时，目标块在目标文档当前结构里的情况。
 * label 为空串表示块里没有文字（例如图片）或就是文档标题，标签只显示文档名。
 */
export type DocumentReferenceBlockState =
  | { readonly status: 'found'; readonly label: string; readonly kind?: 'section' | 'block' }
  | { readonly status: 'missing' };

/** @ 候选的一行：整篇文档，或它下面的一个小节。 */
export type DocumentReferenceSuggestion =
  | { readonly kind: 'document'; readonly candidate: DocumentReferenceCandidate }
  | {
      readonly kind: 'section';
      readonly candidate: DocumentReferenceCandidate;
      readonly section: ReferenceOutlineEntry;
    };

export interface DocumentReferenceUiPort {
  getProjectId(): string | null;
  query(keyword: string): Promise<readonly DocumentReferenceCandidate[]>;
  resolve(documentId: string): Promise<DocumentReferencePresentation>;
  readCached(documentId: string): DocumentReferencePresentation | null;
  /** 目标块的标签与是否还在；按目标的当前正文算，目标变化时随 subscribe 的通知重读。 */
  resolveBlock(documentId: string, blockId: string): Promise<DocumentReferenceBlockState>;
  /** 文档里可以单独引用的小节（不是 Markdown 正文时为空）。 */
  readOutline(documentId: string): Promise<readonly ReferenceOutlineEntry[]>;
  subscribe(documentId: string, listener: () => void): () => void;
  /** onReady：首屏排好后通知，浮层据此露出。blockId 不为空时只预览这一节或这一段。 */
  mountPreview(
    documentId: string,
    blockId: string | null,
    element: HTMLElement,
    signal: AbortSignal,
    onReady: () => void
  ): Promise<() => void>;
  renderIcon(nodeType: string, element: HTMLElement): () => void;
  /** 文档类型图标组件，给 @ 候选菜单（共享菜单组件按组件渲染图标）。 */
  readIcon(nodeType: string): Component;
  /**
   * 打开目标文档；blockId 不为空时跳到这一节并高亮，有来源文档时底部给出回到来源的按钮。
   * sourceDocumentId 是引用所在的文档，内嵌编辑器里没有。
   */
  open(
    presentation: DocumentReferencePresentation,
    jump: { readonly blockId: string | null; readonly sourceDocumentId: string | null }
  ): Promise<void>;
  dispose(): void;
  report(error: unknown): void;
}
