import type { DocumentPreviewImageSource, WorkspaceMarkdownPreview } from '@app/schemas';

/** 一张图片的可显示地址；release 之前有效。 */
export interface WorkspacePreviewImageHandle {
  readonly url: string;
  release(): void;
}
export interface WorkspacePreviewImageRequest {
  readonly source: DocumentPreviewImageSource;
  /** 图片在正文里排出的宽高（CSS px，不含外层缩放）；加载方按自己的输出倍率选档。 */
  readonly widthPx: number;
  readonly heightPx: number;
  readonly signal: AbortSignal;
}
export interface WorkspaceMarkdownPreviewInput {
  readonly content: WorkspaceMarkdownPreview;
  readonly document: Document;
  readonly widthPx: number;
  readonly theme: 'light' | 'dark';
  readonly signal: AbortSignal;
  readonly maxHeight?: number;
  readonly locale?: string;
  /** 行内引用图标由呈现宿主按文档类型提供（失效目标传 null）；portable core 不带图标资源。缺省时只显示标题。 */
  readonly referenceIcon?: (nodeType: string | null) => Node;
  /** 预览内容只带图片清单，字节由呈现宿主按排出的尺寸提供。正文里有图片而没有提供时明确失败。 */
  readonly loadImage?: (request: WorkspacePreviewImageRequest) => Promise<WorkspacePreviewImageHandle>;
  /**
   * 只对全文（未传 maxHeight）有意义，给自己会滚动的 live 预览用：正文排到这个高度（CSS px，自正文顶端起）就交付，
   * 其余的块在交付后分批接着往下排，每批之间让出主线程；这个高度以下的图片先按清单尺寸占位，接近可见范围再加载。
   * 调用方拿到 element 后必须在同一个任务里接入文档：续排在下一个任务开始，要靠真实排版给每批计时。
   * 缺省时全部排完、全部图片加载完才交付，供出图等需要一次画全的消费方使用。
   */
  readonly deliverAtPx?: number;
}
export interface WorkspaceMarkdownPreviewSurface {
  readonly element: HTMLElement;
  /**
   * 全部块都已排进 element 时兑现；没有传 deliverAtPx 时交付即已兑现。
   * 交付后的续排失败时拒绝：只排出一半的正文不能当作全文，消费方必须撤下这份预览。释放之后不再续排，按已结束兑现。
   */
  readonly completed: Promise<void>;
  dispose(): void;
}
