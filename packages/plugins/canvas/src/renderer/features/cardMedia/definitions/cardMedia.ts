import type { Component } from 'vue';
import type {
  DocumentImageAsset,
  DocumentPreviewImageRequest,
  DocumentPreviewRequest,
  DocumentPreviewResult,
  DocumentReferencePresentation,
  WorkspaceMutationEvent,
} from '@app/schemas';
import type { CanvasCard, CanvasCardId, CanvasTextDocument } from '@plugin/canvas/shared';
/** 成功资源在短任务窗口合批，给120Hz场景留一帧内的通知预算；不在绘制RAF中编排。 */
export const CANVAS_CONTENT_NOTIFICATION_INTERVAL_MS = 8;
export const CANVAS_DOCUMENT_PREVIEW_CONCURRENCY = 4;
export const CANVAS_DOCUMENT_PREVIEW_CACHE_BYTES = 32 * 1024 * 1024;
export const CANVAS_DOCUMENT_PREVIEW_CACHE_ENTRIES = 128;
export interface CanvasDocumentPreviewCacheEntry {
  readonly result: DocumentPreviewResult;
  readonly bytes: number;
}
export interface CanvasDocumentPreviewPresentation {
  /** 取得这份结果时文档的授权世代；世代变了，缩略资格要等重新读到预览再定。 */
  readonly authorization: number;
  readonly keep: boolean;
  readonly revision: string;
}
export interface CanvasDocumentPreviewCacheWrite {
  readonly identity: string;
  readonly documentId: string;
  readonly authorization: number;
  readonly result: DocumentPreviewResult;
}
export type CanvasPreviewReadPurpose = 'foreground' | 'prefetch';
export type CanvasDocumentCard = Extract<CanvasCard, { type: 'document' }>;
export interface CanvasPreviewInterestOptions {
  readonly versions: CanvasDocumentReferenceVersions;
  readonly projectId: () => string | null;
  readonly key: (card: CanvasDocumentCard) => string;
  readonly has: (identity: string) => boolean;
  readonly running: () => number;
  readonly read: (card: CanvasDocumentCard) => Promise<DocumentPreviewResult>;
  readonly failed: (failure: Error) => void;
}
export interface CanvasPreviewReadWaiter {
  readonly purpose: CanvasPreviewReadPurpose;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}
export interface CanvasCardMediaPort {
  readImage(documentId: string, assetId: string): Promise<DocumentImageAsset>;
  preview(input: DocumentPreviewRequest): Promise<DocumentPreviewResult>;
  /** 文档卡正文里一张图片的可显示地址（blob:）；与 Host 的悬停预览、详情共用同一份，用完必须 release。 */
  previewImage(
    input: DocumentPreviewImageRequest
  ): Promise<{ readonly url: string; release(): void }>;
  reference(documentId: string): Promise<DocumentReferencePresentation>;
  subscribe(listener: (event: WorkspaceMutationEvent) => void): () => void;
  subscribeAvailability(listener: (documentNodeTypes: readonly string[]) => void): () => void;
  projectId(): string | null;
  openDocument(documentId: string, nodeType: string, title: string | null): Promise<void>;
  /** 文档类型在文件树里的图标；Host 未提供时为 null。 */
  typeIcon?(nodeType: string): Component | null;
}
/** 单目标的两个世代与整组变代计数；预览结果返回本身不改变任何世代。 */
export interface CanvasDocumentReferenceVersions {
  /** 内容世代：文档有任何变动（含正文修改）都换代，预览据此重读。 */
  version(documentId: string): number;
  /** 授权世代：只有可能改变文档身份或可见性的变动才换代（改名、移动、删除、插件启停）；正文修改不换。 */
  authorization(documentId: string): number;
  generation(): number;
}
export type CanvasReferenceMetadataChange =
  | { readonly kind: 'resolved' | 'invalidated' }
  | { readonly kind: 'failed'; readonly error: Error };
/** 卡片内容里来自画布以外的部分（引用的文档、文档预览）的身份。 */
export interface CanvasCardContentIdentity {
  /** 授权世代：引用文档的身份在本次打开期间的版本。改名、移动、删除、插件启停会换代，换代即撤下已显示的卡面；正文修改不换。数值只在本次打开内有意义。 */
  readonly scope: string;
  /** 内容版本：来自内容 owner，与哪次打开无关。同一份内容重新打开后仍相同，可以和上次记住的卡面比对。 */
  readonly revision: string;
}
export interface CanvasCardContent {
  /** scale 是出图像素与卡片 CSS 像素之比；文档卡正文里的图片按它取档。 */
  create(card: CanvasCard, signal: AbortSignal, scale: number): Promise<HTMLElement>;
  /** 卡面和锁定阅读器共用同一份资产读取权限与显示缓存。 */
  prepareText(content: CanvasTextDocument, signal: AbortSignal): Promise<DocumentFragment>;
  stageImage(asset: DocumentImageAsset): Promise<void>;
  releaseStagedImages(assetIds: readonly string[]): void;
  resolveImageSource(source: string): Promise<string>;
  open(card: CanvasCard, opening?: (id: CanvasCardId) => void): Promise<void>;
  documentTitles(): ReadonlyMap<string, string>;
  /** 文档卡标签用的类型图标；预览不可用时为 null。 */
  documentIcon(card: CanvasCard): Promise<Component | null>;
  contentIdentity(card: CanvasCard): CanvasCardContentIdentity;
  /**
   * 这张卡引用的文档是否都已确认当前可见。true 才允许先显示上次记住的卡面；
   * false 表示有文档已删除、移出项目或所属插件停用；null 表示还没查完。
   */
  referencesVisible(card: CanvasCard): boolean | null;
  /** 这张卡引用的文档。 */
  references(card: CanvasCard): readonly string[];
  /** 提前查这些文档当前是否可见；画布内容还没读完时就能开始，卡片出现时结果多半已经在了。 */
  prepareReferences(documentIds: readonly string[]): void;
  /** 这张卡的内容还在读取（文档卡的预览尚未返回）。出图排队时先跳过它，不让同批其他卡陪它等。 */
  loading(card: CanvasCard): boolean;
  refreshReferences(cards: readonly CanvasCard[]): Promise<void>;
  refreshVisible(cards: readonly CanvasCard[]): void;
  thumbnailCards(cards: readonly CanvasCard[]): ReadonlySet<CanvasCardId>;
  retry(): void;
  subscribe(listener: (failure: Error | null) => void): () => void;
  dispose(): void;
}
