import type { ReferenceBlockRange } from '@linnya/markdown-document-core/references';

/** 新笔记里的身份都由调用方生成：根块、块内节点和引用出现位置各有自己的格式。 */
export interface BlockExtractionIdentities {
  readonly rootBlockId: () => string;
  readonly blockId: () => string;
  readonly referenceId: () => string;
}

/** 选中块对应要抽走的部分，以及对话框里说明它用的文字。 */
export interface BlockExtractionSelection {
  readonly kind: ReferenceBlockRange['kind'];
  /** 抽走的根块，按正文顺序；参考文献这类系统块留在原文，不在其中。 */
  readonly blockIds: readonly string[];
  /** 选中块的文字：标题文字（同名标题带上级标题）或段首。 */
  readonly label: string;
  /** 抽到哪一块之前；后面没有正文时为 null。 */
  readonly endBefore: string | null;
  readonly subsections: readonly string[];
  /** 跟着抽走的批注。 */
  readonly annotationIds: readonly string[];
  readonly suggestedName: string;
}

/** 指向原文里被抽走部分的引用；抽出后改指新笔记里对应的块。 */
export interface ExtractedBlocksTarget {
  readonly sourceDocumentId: string;
  readonly blockIds: ReadonlySet<string>;
}

export interface ExtractedBlocksRetarget {
  readonly sourceDocumentId: string;
  readonly newDocumentId: string;
  /** 原文根块 → 新笔记根块。 */
  readonly blockIds: ReadonlyMap<string, string>;
}
