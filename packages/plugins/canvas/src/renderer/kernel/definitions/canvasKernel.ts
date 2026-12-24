import type {
  CanvasCamera,
  CanvasCard,
  CanvasCardId,
  CanvasEdge,
  CanvasEdgeId,
  CanvasElement,
  CanvasPoint,
  CanvasRectangle,
  CanvasTagNames,
} from '../../../shared';
import type { CanvasSpatialProjectionStats } from './canvasSpatialProjection';
import type { CanvasEdgeGeometry } from '../geometry/canvasEdgeGeometry';

export type CanvasKernelIntent =
  | { readonly kind: 'preview-changed' }
  | {
      readonly kind: 'hover';
      readonly id: CanvasCardId | null;
      readonly edgeId: CanvasEdgeId | null;
    }
  | { readonly kind: 'select'; readonly ids: readonly CanvasCardId[]; readonly additive: boolean }
  | { readonly kind: 'select-edge'; readonly id: CanvasEdgeId | null }
  | {
      readonly kind: 'move';
      readonly ids: readonly CanvasCardId[];
      readonly positions: readonly CanvasCardPosition[];
      readonly dx: number;
      readonly dy: number;
      readonly copy?: boolean;
    }
  | { readonly kind: 'editing'; readonly ids: readonly CanvasCardId[]; readonly active: boolean }
  | { readonly kind: 'open'; readonly id: CanvasCardId }
  | {
      readonly kind: 'context';
      readonly point: CanvasPoint;
      readonly id: CanvasCardId | null;
      readonly edgeId?: CanvasEdgeId | null;
    }
  | { readonly kind: 'camera'; readonly camera: CanvasCamera }
  | ({ readonly kind: 'render-status' } & CanvasRenderStatus);
export interface CanvasRenderStatus {
  readonly limited: boolean;
  readonly phase: 'ready' | 'restoring';
  readonly message: string | null;
}
export interface CanvasGuide {
  readonly from: CanvasPoint;
  readonly to: CanvasPoint;
}
/**
 * 拖动中的非持久提示，同一次指针移动一起算出、一起替换：对齐与等距参考线，
 * 以及松手会把卡收进去的分区（描边）。手势结束或取消时整体清空。
 */
export interface CanvasDragHints {
  readonly guides: readonly CanvasGuide[];
  readonly sections: readonly CanvasRectangle[];
}
export const NO_CANVAS_DRAG_HINTS: CanvasDragHints = { guides: [], sections: [] };
export interface CanvasCardPosition extends CanvasPoint {
  readonly id: CanvasCardId;
}
export interface CanvasSceneMotionOptions {
  readonly animateIds?: readonly CanvasCardId[];
  readonly batch?: boolean;
}
/** 画布里属于界面而不是内容的颜色：选中与参考线、页面底色、连线墨色与标签字色。 */
export interface CanvasChromeColors {
  readonly accent: number;
  readonly background: number;
  readonly ink: number;
  readonly label: number;
}
/** 选中描边的实时外框；id 为 null 表示尚未提交的新卡。 */
export interface CanvasSelectionFrame {
  readonly id: CanvasCardId | null;
  readonly rectangle: CanvasRectangle;
}
export interface CanvasAppearance {
  readonly dark: boolean;
  readonly moonBlue?: boolean;
  readonly material: 'paper' | 'card';
  readonly overview: 'titles' | 'thumbnails';
  /**
   * 缩小时连线标签是否随画面缩小、进入概览后不画。交互画布开启；出图 worker 与探针不设，
   * 标签保持固定大小，导出的图不因为整板缩小而丢标签。
   */
  readonly scaleLabels?: boolean;
  /** 有 DOM 主题的窗口由 Renderer UI token 解析；隐藏出图 worker 与探针没有主题，用画布自带浅/深色。 */
  readonly chrome?: CanvasChromeColors;
}
export interface CanvasRasterTile {
  readonly bitmap: ImageBitmap;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}
export interface CanvasKernel {
  readonly canvas: HTMLCanvasElement;
  setElements(elements: readonly CanvasElement[], options?: CanvasSceneMotionOptions): void;
  setCamera(camera: CanvasCamera): void;
  readCamera(): CanvasCamera;
  animateCamera(camera: CanvasCamera, durationMs?: number): void;
  finishTransitions(ids?: readonly CanvasCardId[]): void;
  readDisplayPosition(id: CanvasCardId): CanvasPoint | null;
  isMoving(): boolean;
  /** 正在拖动（不含改尺寸）的卡，画在最上层；松手或取消后为空。变化时发 preview-changed。 */
  readDraggedIds(): readonly CanvasCardId[];
  readRenderStatus(): CanvasRenderStatus;
  readResolution(): number;
  setSelection(ids: readonly CanvasCardId[]): void;
  readSelection(): readonly CanvasCardId[];
  setEditingCard(id: CanvasCardId | null): void;
  /** 编辑、新建草稿与改尺寸期间，选中描边跟随实时外框；编辑态与选中态共用同一段描边绘制。 */
  setSelectionFrame(frame: CanvasSelectionFrame | null): void;
  hasBitmap(id: CanvasCardId, key: string): boolean;
  readRasterReceipt(
    id: CanvasCardId,
    key: string
  ): {
    readonly acceptedAfterRender: number;
    readonly firstPresented: boolean;
    readonly rendered: boolean;
  } | null;
  setDragPreview(ids: readonly CanvasCardId[], dx: number, dy: number): void;
  /** 改尺寸实时预览，与拖动共用预览通道，由 clearDragPreview 撤掉。 */
  setResizePreview(id: CanvasCardId, frame: CanvasRectangle): void;
  clearDragPreview(): void;
  setBrush(rectangle: CanvasRectangle | null): void;
  setDragHints(hints: CanvasDragHints): void;
  setBitmap(id: CanvasCardId, revision: number, key: string, bitmap: ImageBitmap): boolean;
  setRasterTiles(
    id: CanvasCardId,
    revision: number,
    key: string,
    tiles: readonly CanvasRasterTile[]
  ): boolean;
  /**
   * 这张卡当前的授权世代（它引用的文档身份是否仍然可见）。世代一变立即撤掉已有位图：
   * 旧内容不能在尚未确认仍可见的新世代里继续显示。同一世代内的内容更新不经这里，由位图键不同触发重新出图并淡入。
   */
  setRasterScope(id: CanvasCardId, scope: string): void;
  /** 立即结束这张卡的位图淡入：新旧两层内容相同时直接替换，避免相同画面叠化时变淡一下。 */
  finishRasterFade(id: CanvasCardId): void;
  /**
   * 当前显示的整卡位图：覆盖全卡、单一采样、不在淡入中才返回，否则为 null。
   * 位图仍归内核所有，调用方只能在同一任务内同步读取，不得关闭或保留。
   */
  readSettledRaster(
    id: CanvasCardId
  ): { readonly key: string; readonly tiles: readonly CanvasRasterTile[] } | null;
  /** 这张卡的原图不再需要读回：关掉它，像素只留纹理里的一份。之后 readSettledRaster 对这些图返回 null。 */
  closeRasterSource(id: CanvasCardId): void;
  invalidateBitmaps(): void;
  setAppearance(appearance: CanvasAppearance): void;
  /**
   * 改显示尺寸并当场重画。transient 表示尺寸还在连续变化（布局过渡、拖动窗口）：内核可以给绘图缓冲留余量，
   * 不必每帧重新分配；调用方必须在尺寸停下后不带 transient 再调一次，把缓冲收回到精确尺寸。
   */
  resize(width: number, height: number, resolution?: number, transient?: boolean): void;
  fit(rectangles: readonly CanvasRectangle[]): void;
  hitTest(point: CanvasPoint): CanvasCard | null;
  hitTestEdge(point: CanvasPoint): CanvasEdge | null;
  /** 盖住卡面的 DOM 叠层把收到的按下交给画布手势；没有安装交互（只读预览、出图 worker）时不做事。 */
  press(event: PointerEvent): void;
  setSelectedEdge(id: CanvasEdgeId | null): void;
  setHoveredCard(id: CanvasCardId | null): void;
  /** 指针下的连线：按与选中卡相连的线同一种加深样式画出，提示这条线可以点选。 */
  setHoveredEdge(id: CanvasEdgeId | null): void;
  setDocumentTitles(titles: ReadonlyMap<string, string>): void;
  setThumbnailCards(ids: ReadonlySet<CanvasCardId>): void;
  /**
   * 马上会画上记住的卡面的卡：位图到之前先不显示身份牌，只露纸面。
   * 否则会先闪一下标题再换成内容。调用方负责在位图装入、放弃或出图失败后把卡移出集合。
   */
  setRasterAwaited(ids: ReadonlySet<CanvasCardId>): void;
  /** 卡片上存的工作区标签 ID → 当前名称；状态印签与卡下标签按它显示。 */
  setTagNames(names: CanvasTagNames): void;
  readEdgeGeometry(id: CanvasEdgeId): CanvasEdgeGeometry | null;
  readCard(id: CanvasCardId): CanvasCard | null;
  visibleCards(): readonly CanvasCard[];
  renderableCards(): readonly CanvasCard[];
  rasterCards(): readonly CanvasCard[];
  readVisibleCardRegions(id: CanvasCardId): readonly CanvasRectangle[];
  readUnoccludedCardRegions?(id: CanvasCardId): readonly CanvasRectangle[];
  readPrefetchCards?(region: CanvasRectangle, limit: number): readonly CanvasCard[];
  readMissingBitmapRegions(
    id: CanvasCardId,
    key: string,
    regions: readonly CanvasRectangle[],
    resolution: { readonly scale: number; readonly exact: boolean }
  ): readonly CanvasRectangle[];
  screenToWorld(point: CanvasPoint): CanvasPoint;
  worldToScreen(point: CanvasPoint): CanvasPoint;
  captureImage(format: 'png' | 'jpeg', quality?: number): Promise<string>;
  readStats(): CanvasSpatialProjectionStats & {
    readonly cards: number;
    readonly edges: number;
    readonly bitmaps: number;
    readonly bitmapBytes: number;
    /** 其中还留着原图的部分：这些像素在显卡进程里各有两份。 */
    readonly bitmapSourceBytes: number;
    readonly renders: number;
    readonly bitmapBudgetBytes: number;
    readonly rasterTiles: number;
    readonly fadingCards: number;
    readonly retiringBytes: number;
    readonly retiringTiles: number;
    readonly sceneTransitions: number;
    readonly cameraTransition: boolean;
    readonly viewportCards: number;
    readonly renderableCards: number;
    readonly rasterCards: number;
    readonly identityPages: number;
    readonly identityEntries: number;
    readonly identityBytes: number;
    readonly identityCanvasBytes: number;
    readonly identityPageUpdates: number;
    readonly identityActiveLabels: number;
    readonly estimatedTextureBytes: number;
    readonly textureBudgetBytes: number;
    readonly lineMeshBuilds: number;
    readonly visibleEdges: number;
  };
  destroy(): void;
}

export type CanvasInteractionKernel = Pick<
  CanvasKernel,
  | 'canvas'
  | 'readCamera'
  | 'setCamera'
  | 'screenToWorld'
  | 'hitTest'
  | 'hitTestEdge'
  | 'setHoveredCard'
  | 'setHoveredEdge'
  | 'visibleCards'
  | 'readSelection'
  | 'readDisplayPosition'
  | 'setBrush'
  | 'setDragHints'
  | 'setDragPreview'
  | 'clearDragPreview'
> & { readonly readCard?: CanvasKernel['readCard'] };
