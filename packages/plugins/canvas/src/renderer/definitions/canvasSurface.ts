import type {
  EmbeddedMarkdownEditor,
  EmbeddedMarkdownEditorOptions,
} from '@plugin/renderer/embeddedMarkdownEditor';
import type { Ref } from 'vue';
import type {
  CanvasCamera,
  CanvasCard,
  CanvasCardId,
  CanvasEdgeId,
  CanvasElement,
  CanvasElementId,
  CanvasPoint,
  CanvasRectangle,
  CanvasTagsResult,
} from '@plugin/canvas/shared';
import type { CanvasDocumentPort } from '../features/canvasDocument';
import type { CanvasCardContentIdentity } from '../features/cardMedia';
import type { CanvasRasterMemory } from '../features/rasterMemory';
import type { CanvasArrangementPort } from '../features/layoutCommands';
import type { CanvasRestoredMessage } from './canvasHistoryRestoration';
import type { CanvasViewportInsets } from '../kernel/navigation';
export type CanvasViewportSize = Pick<CanvasRectangle, 'width' | 'height'>;

export interface CanvasSurfaceOptions {
  readonly host: HTMLElement;
  readonly editorHost: HTMLElement;
  readonly stagingHost: HTMLElement;
  readonly documentId: string;
  readonly descriptionId?: string;
  /** 页面上浮在舞台四边的界面此刻盖住多少；不给时视为没有浮层（例如测试里的裸舞台）。 */
  readonly readChromeInsets?: () => CanvasViewportInsets;
  /**
   * 顶部命令条与底栏挂入 DOM 后兑现的信号；首次打开且无记忆视角时等它就位再测遮挡并首次装入卡片，
   * 保证首帧即落在与“适应视图”相同的位置，不先错位再跳。不给时立即装入。
   */
  readonly chromeReady?: Promise<void>;
}
export interface CanvasSurfacePorts {
  readonly document: CanvasDocumentPort;
  readonly arrangement?: CanvasArrangementPort;
  createEditor(options: EmbeddedMarkdownEditorOptions): EmbeddedMarkdownEditor;
  markDirty(dirty: boolean): void;
  subscribeRestored(listener: (message: CanvasRestoredMessage) => void): () => void;
  /** scale 是出图像素与卡片 CSS 像素之比，文档卡据此取够清晰的图片。 */
  createContent(card: CanvasCard, signal: AbortSignal, scale: number): Promise<HTMLElement>;
  readContentIdentity?(card: CanvasCard): CanvasCardContentIdentity;
  /** 见 CanvasCardContent.referencesVisible。 */
  readReferencesVisible?(card: CanvasCard): boolean | null;
  readReferences?(card: CanvasCard): readonly string[];
  /** 上次打开时记住的卡面；不提供时每次打开都从占位开始。 */
  readonly rasterMemory?: CanvasRasterMemory;
  /** 内容还在读取的卡；读完会经 subscribeContent 通知。 */
  readContentLoading?(card: CanvasCard): boolean;
  readDocumentTitles?(): ReadonlyMap<string, string>;
  readThumbnailCards?(cards: readonly CanvasCard[]): ReadonlySet<CanvasCardId>;
  refreshVisibleContent?(cards: readonly CanvasCard[]): void;
  retryContent?(): void;
  refreshReferences?(cards: readonly CanvasCard[]): Promise<void>;
  subscribeContent?(listener: (failure: Error | null) => void): () => void;
  prepareClipboard?(
    ids: readonly CanvasElementId[]
  ): Promise<{ readonly elements: readonly CanvasElement[]; readonly text: string }>;
  pasteImages?(files: readonly File[], point: CanvasPoint): Promise<void>;
  openCard?(card: CanvasCard): Promise<void>;
  /** 锁定文字卡只读阅读与复制入口；不申请编辑租约，也不改写文档。 */
  openLockedText?(card: Extract<CanvasCard, { type: 'text' }>): void;
  cardOpened?(id: CanvasCardId): void;
  resolveImageSource?(source: string): Promise<string>;
  /** 工作区标签目录与卡片上标签 ID 的当前名称；不提供时卡片不显示标签。 */
  readTags?(ids: readonly string[]): Promise<CanvasTagsResult>;
}
export interface CanvasSurfaceState {
  readonly camera: Readonly<Ref<CanvasCamera>>;
  readonly error: Readonly<Ref<string | null>>;
  readonly context: Readonly<
    Ref<{
      readonly point: CanvasPoint;
      readonly id: CanvasCardId | null;
      readonly edgeId?: CanvasEdgeId | null;
    } | null>
  >;
  readonly renderNotice: Readonly<Ref<string | null>>;
  /** 最近一次进入正文编辑时没能生成精确预览的卡；只在这张卡的编辑草稿开着时提示。 */
  readonly previewUnavailableId: Readonly<Ref<CanvasCardId | null>>;
  readonly hoveredId: Readonly<Ref<CanvasCardId | null>>;
  readonly detailId: Readonly<Ref<CanvasCardId | null>>;
  readonly displayVersion: Readonly<Ref<number>>;
  /** 当前表面CSS像素，不是世界坐标尺寸。 */
  readonly viewport: Readonly<Ref<CanvasViewportSize>>;
  setCamera(camera: CanvasCamera): void;
  fail(message: string): void;
  clearFailure(): void;
  setContext(
    context: {
      readonly point: CanvasPoint;
      readonly id: CanvasCardId | null;
      readonly edgeId?: CanvasEdgeId | null;
    } | null
  ): void;
  setHovered(id: CanvasCardId | null): void;
  setDetailVisible(id: CanvasCardId, visible: boolean): void;
  advanceDisplay(): void;
  setViewport(value: CanvasViewportSize): void;
  setRenderNotice(message: string | null): void;
  setPreviewUnavailable(id: CanvasCardId | null): void;
}
