import type {
  DocumentBacklinkMention,
  DocumentBacklinkOccurrences,
  DocumentOccurrenceContext,
  DocumentMentionLinkRequest,
  DocumentMentionLinkResult,
} from '@app/schemas';

export interface BacklinksPanelScope {
  readonly projectId: string;
  /** 打开列表的文档，也就是被引用的目标。 */
  readonly documentId: string;
}

export interface BacklinksPanelState extends DocumentBacklinkOccurrences {
  readonly phase: 'loading' | 'ready' | 'failed' | 'closed';
  readonly error: boolean;
  /** 一次“设为引用”正在进行：按钮全部禁用，列表刷新前不能再点（第几处会随正文变化）。 */
  readonly linking: boolean;
  /** 上一次“设为引用”没有改正文的原因，下一次操作前一直显示。 */
  readonly linkNotice: Exclude<DocumentMentionLinkResult['status'], 'linked'> | null;
}

/** 来源里的那一处：引用按 referenceId 找，提及按名字数根块里的第几处。 */
export type BacklinkOccurrenceHit =
  | { readonly kind: 'reference'; readonly referenceId: string }
  | { readonly kind: 'mention'; readonly phrase: string; readonly ordinal: number };

/** 列表里点一行时要去的地方。 */
export interface BacklinkOccurrenceTarget {
  readonly sourceDocumentId: string;
  readonly blockId: string | null;
  readonly hit: BacklinkOccurrenceHit | null;
}

/**
 * 跳到来源里那一处的能力，由 App 接到编辑器上（本 domain 不依赖编辑器）。
 * 跳过去以后底部的“回到”指向 returnTo。
 */
export interface BacklinkOccurrenceJump {
  readonly projectId: string;
  readonly document: { readonly documentId: string; readonly title: string | null; readonly nodeType: string };
  readonly blockId: string | null;
  readonly hit: BacklinkOccurrenceHit | null;
  readonly returnTo: { readonly documentId: string; readonly projectId: string; readonly title: string; readonly nodeType: string } | null;
}
export type OpenBacklinkOccurrence = (jump: BacklinkOccurrenceJump) => Promise<void>;

export interface BacklinksPanelPort {
  list(scope: BacklinksPanelScope): Promise<DocumentBacklinkOccurrences>;
  link(request: DocumentMentionLinkRequest): Promise<DocumentMentionLinkResult>;
  open(target: BacklinkOccurrenceTarget): Promise<void>;
  subscribe(listener: () => void): () => void;
}


/** 弹窗里的一行。非 Markdown 来源没有正文位置，context 为空，显示处数。 */
export interface BacklinkRowView {
  readonly key: string;
  readonly sourceTitle: string;
  readonly sourceNodeType: string;
  readonly section: string | null;
  readonly context: DocumentOccurrenceContext | null;
  readonly referenceCount: number;
  readonly pendingRemoval: boolean;
  readonly target: BacklinkOccurrenceTarget;
  /** 只有“可能提及”有：设为引用要用。 */
  readonly mention: DocumentBacklinkMention | null;
}

export interface BacklinkGroupView {
  readonly kind: 'confirmed' | 'pending' | 'mentions';
  readonly count: number;
  readonly rows: readonly BacklinkRowView[];
  /** 待接受组：提议来自哪些文档，说明里写“在‘X’里接受”。 */
  readonly sourceTitles: readonly string[];
}
