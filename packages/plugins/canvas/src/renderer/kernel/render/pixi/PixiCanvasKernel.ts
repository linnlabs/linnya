import { createTimer } from '@linnya/renderer-ui';
import { CanvasSelectionProjection } from './CanvasSelectionProjection';
import { CanvasCardPreview } from './CanvasCardPreview';
import { CanvasCardPresentation } from './CanvasCardPresentation';
import { CanvasMapTitleOrder } from './CanvasMapTitleOrder';
import {
  createCanvasCardBackgrounds,
  destroyCanvasCardBackgrounds,
  repaintCanvasCardBackgrounds,
} from './createCanvasCardBackground';
import type { CanvasCardView } from './definitions/canvasCardView';
import type { CanvasKernelOptions } from '../../definitions/canvasKernelOptions';
import {
  DEFAULT_CANVAS_KERNEL_TEXT,
  type CanvasKernelText,
} from '../../definitions/canvasKernelText';
import { Container, type Application } from 'pixi.js';
import {
  canvasScreenToWorld,
  canvasWorldToScreen,
  type CanvasCamera,
  type CanvasCard,
  type CanvasCardId,
  type CanvasEdge,
  type CanvasEdgeId,
  type CanvasElement,
  type CanvasPoint,
  type CanvasRectangle,
} from '../../../../shared';
import type {
  CanvasAppearance,
  CanvasDragHints,
  CanvasKernel,
  CanvasKernelIntent,
  CanvasRasterTile,
  CanvasRenderStatus,
  CanvasSceneMotionOptions,
  CanvasSelectionFrame,
} from '../../definitions/canvasKernel';
import { installCanvasInteraction } from '../../interaction/installCanvasInteraction';
import type { CanvasInteractionControl } from '../../definitions/canvasInteraction';
import { CanvasMapLabels } from './CanvasMapLabels';
import { CanvasLines } from './CanvasLines';
import { CanvasSpatialProjection } from '../../geometry/CanvasSpatialProjection';
import type { CanvasBitmapCache } from './CanvasBitmapCache';
import { CanvasSceneMotion } from './CanvasSceneMotion';
import { CanvasSceneElements } from './CanvasSceneElements';
import { canvasFitCamera } from '../../geometry/canvasFitCamera';
import type { CanvasIdentityAtlas } from './CanvasIdentityAtlas';
import { createCanvasIdentityTextMeasure } from './canvasIdentityTextRaster';
import { readCanvasWindowWidth } from './CanvasBackingSize';
import { CanvasFrameDrawing } from './CanvasFrameDrawing';
import { canvasStandaloneChrome } from './canvasStandaloneChrome';
import { createCanvasCardTextureCaches } from './createCanvasCardTextureCaches';
import {
  CANVAS_TEXTURE_BUDGET_BYTES,
  clearCanvasKernelState,
  readCanvasKernelStats,
} from './readCanvasKernelStats';
import * as sectionScene from './canvasSectionScene';

export class PixiCanvasKernel implements CanvasKernel {
  readonly canvas: HTMLCanvasElement;
  private readonly world = new Container({ isRenderGroup: true });
  private readonly overlayLayer = new Container();
  private readonly lines = new CanvasLines();
  private readonly cardLayer = new Container();
  private readonly sectionLayer = new Container();
  private deferLineMaskUpdate = false;
  private readonly backgrounds = createCanvasCardBackgrounds();
  private readonly views = new Map<CanvasCardId, CanvasCardView>();
  private readonly cards = new Map<CanvasCardId, CanvasCard>();
  private readonly bitmaps: CanvasBitmapCache;
  private readonly identities: CanvasIdentityAtlas;
  private readonly presentation: CanvasCardPresentation;
  private readonly scene: CanvasSceneMotion;
  private readonly retiringLabels = new Set<CanvasCardId>();
  private readonly retiringViews = new Map<CanvasCardId, CanvasCardView>();
  private readonly elements: CanvasSceneElements;
  private cameraStyleChanged = false;
  private readonly selected = new Set<CanvasCardId>();
  private readonly selectionProjection = new CanvasSelectionProjection(
    this.cards,
    this.selected,
    this.backgrounds
  );
  private readonly dragOriginals = new Map<CanvasCardId, CanvasCard>();
  private readonly preview = new CanvasCardPreview({
    views: this.views,
    cards: this.cards,
    originals: this.dragOriginals,
    freeze: ids => this.scene.freeze(ids),
    move: view => this.scene.apply(view),
    resize: view => this.presentation.updateView(view),
    readMaterial: () => this.appearance.material,
  });
  private editingCard: CanvasCardId | null = null;
  private readonly text: CanvasKernelText;
  private readonly mapLabels: CanvasMapLabels;
  private readonly titleOrder: CanvasMapTitleOrder;
  private readonly spatial = new CanvasSpatialProjection();
  private camera: CanvasCamera = { x: 0, y: 0, zoom: 1 };
  private appearance: CanvasAppearance = { dark: false, material: 'paper', overview: 'titles' };
  private readonly interaction: CanvasInteractionControl;
  private readonly reduced: boolean;
  private readonly capture: boolean;
  private readonly motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly motionChanged = () => {
    const enabled = !this.capture && !this.reduced && !this.motionPreference.matches;
    this.bitmaps.setMotionEnabled(enabled);
    this.scene.setEnabled(enabled);
  };
  private readonly software: boolean;
  private readonly drawing: CanvasFrameDrawing;
  private readonly notify?: (intent: CanvasKernelIntent) => void;

  private width: number;
  private height: number;

  /**
   * 创建入口传入实际分配的尺寸与提前读到的绘制方式（见 createPixiCanvasKernel）。
   * 构造时不再同步询问 GPU，复用的应用此刻缓冲正在重新分配，问一次就要等它。
   */
  constructor(
    private readonly app: Application,
    options: CanvasKernelOptions,
    initial: {
      readonly width: number;
      readonly height: number;
      readonly bufferWidth: number;
      readonly software: boolean;
    },
    private readonly returnApplication: (app: Application) => void
  ) {
    const { width, height, bufferWidth } = initial;
    this.width = width;
    this.height = height;
    this.text = options.text ?? DEFAULT_CANVAS_KERNEL_TEXT;
    this.mapLabels = new CanvasMapLabels(this.text.blankTitle);
    this.canvas = app.canvas;
    this.capture = options.renderingMode === 'capture';
    this.software = initial.software;
    this.reduced = this.software && options.renderingMode !== 'capture';
    this.notify = options.onIntent;
    if (this.reduced) app.renderer.resize(Math.max(1, width), Math.max(1, height), 1);
    this.lines.setReduced(this.reduced);
    // 先定元素样式：缓冲按窗口宽度分配时，CanvasBackingSize 初始化会把盒子改回显示尺寸。
    this.canvas.style.cssText = 'display:block;touch-action:none;width:100%;height:100%';
    // 软件绘制逐像素在 CPU 上画，多出的宽度不值得；它与没要求留宽度的画布都按显示尺寸分配。
    const exact = this.reduced || !options.reserveWindowWidth;
    this.drawing = new CanvasFrameDrawing(app, {
      buffer: {
        allocatedWidth: exact ? Math.max(1, width) : bufferWidth,
        floorWidth: exact ? () => 0 : readCanvasWindowWidth,
      },
      readIdentities: () => this.identities,
      readCaptureFrame: () => ({
        width: this.width,
        height: this.height,
        background: (this.appearance.chrome ?? canvasStandaloneChrome(this.appearance.dark))
          .background,
      }),
      lost: () => this.bitmaps.clear(),
      restored: () => this.rebuildTextures(),
      software: this.software,
      text: this.text,
      notify: this.notify,
    });
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', this.text.surfaceLabel());
    options.host.append(this.canvas);
    this.mountStageLayers();
    const caches = createCanvasCardTextureCaches({
      textureBudgetBytes: CANVAS_TEXTURE_BUDGET_BYTES,
      bitmapBudgetBytes: options.bitmapBudgetBytes ?? CANVAS_TEXTURE_BUDGET_BYTES,
      upload: source => app.renderer.texture.initSource(source),
      readRenderCount: () => this.drawing.readRenderCount(),
      requestDraw: () => this.drawing.schedule(),
      changed: id => {
        // 整代安装会在末尾统一投影；资源仍已同步释放，此时不必再投影尚未换新的旧view。
        if (this.elements.installing) return;
        const view = this.views.get(id);
        if (!this.drawing.isDestroyed() && view) {
          this.presentation.updateView(view);
          this.drawing.schedule();
        }
      },
    });
    this.identities = caches.identities;
    this.bitmaps = caches.bitmaps;
    this.presentation = this.createPresentation();
    this.titleOrder = new CanvasMapTitleOrder({
      cards: this.cards,
      selected: this.selected,
      retiringLabels: this.retiringLabels,
      retiringViews: this.retiringViews,
      keepsThumbnail: card => this.presentation.keepsThumbnail(card),
    });
    this.scene = new CanvasSceneMotion({
      project: (ids, opacity, camera) => this.projectSceneMotion(ids, opacity, camera),
      removed: id => this.elements.removeRetiringView(id),
      complete: id => {
        const view = this.views.get(id);
        if (view) view.visibleAfterRender = this.drawing.readRenderCount();
      },
      appeared: id => {
        const view = this.views.get(id);
        if (view) view.firstVisibleAfterRender = this.drawing.readRenderCount();
      },
      camera: camera => this.updateCameraState(camera),
    });
    this.elements = new CanvasSceneElements({
      views: this.views,
      retiringViews: this.retiringViews,
      retiringLabels: this.retiringLabels,
      cards: this.cards,
      dragOriginals: this.dragOriginals,
      readEditingCard: () => this.editingCard,
      scene: this.scene,
      presentation: this.presentation,
      bitmaps: this.bitmaps,
      identities: this.identities,
      mapLabels: this.mapLabels,
      titleOrder: this.titleOrder,
      preview: this.preview,
      spatial: this.spatial,
      refresh: () => this.refreshCamera(true, true),
    });
    this.motionChanged();
    this.motionPreference.addEventListener('change', this.motionChanged);
    this.interaction = options.onIntent
      ? installCanvasInteraction(this, options.onIntent, {
          readonly: options.readonly,
          readReadonly: options.readReadonly,
          readPreferences: options.readInteractionPreferences,
        })
      : { press: () => undefined, dispose: () => undefined };
    // 图层和交互都已装配。首条状态可直接交给表面，不必猜构造函数何时返回。
    this.notify?.({ kind: 'render-status', ...this.drawing.readRenderStatus() });
  }
  private mountStageLayers(): void {
    this.world.addChild(this.cardLayer);
    this.overlayLayer.addChild(
      this.selectionProjection.draftLayer,
      this.selectionProjection.guideLayer,
      this.selectionProjection.selectionLayer
    );
    this.app.stage.addChild(
      this.sectionLayer,
      this.lines.below,
      this.world,
      this.overlayLayer,
      this.lines.above,
      this.mapLabels.sprite
    );
  }
  /**
   * 上下文真正丢失的场合是显卡进程重启。二维画布的像素也在那个进程里，Pixi 照原来源重新上传只会得到空白，
   * 所以纸面、标题和标签全部重画。正文位图在丢失当场就作废了，由出图方重新给；几何由 Pixi 自己恢复。
   */
  private rebuildTextures(): void {
    repaintCanvasCardBackgrounds(this.backgrounds);
    this.identities.rebuild();
    this.mapLabels.rebuild();
    this.lines.clearLabelTextures();
    this.refreshCamera(true);
  }
  private updateLabels(): void {
    this.mapLabels.draw({
      cards: this.titleOrder.read(),
      obstacles: this.cards.values(),
      camera: this.camera,
      width: this.width,
      height: this.height,
      dark: this.appearance.dark,
      visible: this.camera.zoom < 0.3 && this.appearance.overview === 'titles',
      readTitle: card => this.presentation.title(card),
      readOpacity: id => this.scene.readOpacity(id),
    });
  }
  private redrawGuides(): void {
    this.selectionProjection.drawGuides(this.camera.zoom);
  }
  private repaintSelection(): void {
    this.selectionProjection.drawSelection(this.camera.zoom);
    this.drawing.schedule();
  }
  setDragHints(hints: CanvasDragHints): void {
    this.selectionProjection.setDragHints(hints);
    this.redrawGuides();
    this.drawing.schedule();
  }
  private lineMask(): CanvasRectangle[] {
    return [...this.presentation.readRegions()].flatMap(([id, regions]) =>
      this.scene.opaque(id) && this.cards.get(id)?.type !== 'section' ? regions : []
    );
  }
  private redrawEdges(): void {
    this.lines.setElements(this.elements.edges, this.cards, this.lineMask());
  }
  private refreshCamera(styleChanged = false, edgesChanged = false, skipLabels = false): void {
    sectionScene.placeCanvasWorldLayers(
      [this.world, this.sectionLayer, this.overlayLayer],
      this.camera
    );
    this.deferLineMaskUpdate = true;
    try {
      this.presentation.projectCards(styleChanged);
    } finally {
      this.deferLineMaskUpdate = false;
    }
    if (!skipLabels) this.updateLabels();
    if (styleChanged) this.selectionProjection.drawSelection(this.camera.zoom);
    if (edgesChanged) this.redrawEdges();
    this.lines.setCamera(this.camera, this.width, this.height, this.app.renderer.resolution);
    this.drawing.schedule();
  }

  setElements(elements: readonly CanvasElement[], options: CanvasSceneMotionOptions = {}): void {
    this.elements.install(elements, options);
  }
  private createPresentation(): CanvasCardPresentation {
    return new CanvasCardPresentation({
      text: this.text,
      backgrounds: this.backgrounds,
      measureIdentity: createCanvasIdentityTextMeasure(),
      context: {
        readCamera: () => this.camera,
        readWidth: () => this.width,
        readHeight: () => this.height,
        readAppearance: () => this.appearance,
        selected: this.selected,
        readEditingCard: () => this.editingCard,
        isLifted: id => this.preview.lifted.has(id),
        readRenders: () => this.drawing.readRenderCount(),
        readContextLost: () => this.drawing.hasContextLost(),
        readDestroyed: () => this.drawing.isDestroyed(),
        readResolution: () => this.app.renderer.resolution,
      },
      reduced: this.reduced,
      layer: this.cardLayer,
      sectionLayer: this.sectionLayer,
      bitmaps: this.bitmaps,
      identities: this.identities,
      mapLabels: this.mapLabels,
      views: this.views,
      retiringViews: this.retiringViews,
      cards: this.cards,
      spatial: this.spatial,
      readOrdered: () => this.elements.ordered,
      maskChanged: () => this.lines.setMask(this.lineMask(), this.deferLineMaskUpdate),
      hasMotion: id => this.scene.has(id),
      applyMotion: view => this.scene.apply(view),
      refreshTitleOrder: () => this.titleOrder.refresh(),
      updateLabels: () => this.updateLabels(),
      schedule: () => this.drawing.schedule(),
    });
  }
  setDocumentTitles(titles: ReadonlyMap<string, string>): void {
    this.presentation.setDocumentTitles(titles);
  }
  setRasterAwaited(ids: ReadonlySet<CanvasCardId>): void {
    this.presentation.setRasterAwaited(ids);
  }
  setThumbnailCards(ids: ReadonlySet<CanvasCardId>): void {
    this.presentation.setThumbnailCards(ids);
  }
  setTagNames(names: Parameters<CanvasKernel['setTagNames']>[0]): void {
    this.presentation.setTagNames(names);
  }
  setRasterScope(id: CanvasCardId, scope: string): void {
    this.presentation.setRasterScope(id, scope);
  }
  finishRasterFade(id: CanvasCardId): void {
    this.bitmaps.finishTransitions([id]);
  }
  readSettledRaster(id: CanvasCardId): ReturnType<CanvasKernel['readSettledRaster']> {
    return this.presentation.readSettledRaster(id);
  }
  closeRasterSource(id: CanvasCardId): void {
    // 软件绘制时留着：图一到就逐张上传、关掉，浏览器会连续几秒不出帧，后面整批正文等不到绘制而超时。
    if (!this.software) this.bitmaps.closeSources(id);
  }
  readRasterReceipt(id: CanvasCardId, key: string): ReturnType<CanvasKernel['readRasterReceipt']> {
    return this.presentation.readRasterReceipt(id, key);
  }
  setBitmap(id: CanvasCardId, revision: number, key: string, bitmap: ImageBitmap): boolean {
    return this.installed(id, revision, () =>
      this.presentation.setBitmap(id, revision, key, bitmap)
    );
  }
  setRasterTiles(
    id: CanvasCardId,
    revision: number,
    key: string,
    tiles: readonly CanvasRasterTile[]
  ): boolean {
    return this.installed(id, revision, () =>
      this.presentation.setRasterTiles(id, revision, key, tiles)
    );
  }
  private installed(id: CanvasCardId, revision: number, install: () => boolean): boolean {
    // 改尺寸后的新排版直接替换旧排版：两种宽度的正文交叉淡变会叠出重影。
    if (this.cards.get(id)?.revision === revision && this.preview.takeSwap(id))
      this.bitmaps.remove(id);
    const accepted = install();
    if (accepted) this.preview.contentInstalled(id);
    return accepted;
  }
  visibleCards(): readonly CanvasCard[] {
    return this.presentation.visibleCards();
  }
  renderableCards(): readonly CanvasCard[] {
    return this.presentation.renderableCards();
  }
  rasterCards(): readonly CanvasCard[] {
    // 改尺寸预览中的显示副本仍是旧修订，按它排版会把新宽度的正文记在旧版本名下。
    const cards = this.presentation.rasterCards();
    const resizing = this.preview.resizing;
    return resizing ? cards.filter(card => card.id !== resizing) : cards;
  }
  readVisibleCardRegions(id: CanvasCardId): readonly CanvasRectangle[] {
    return this.presentation.readVisibleCardRegions(id);
  }
  readUnoccludedCardRegions(id: CanvasCardId): readonly CanvasRectangle[] {
    return this.presentation.readUnoccludedCardRegions(id);
  }
  readPrefetchCards(region: CanvasRectangle, limit: number): readonly CanvasCard[] {
    return this.presentation.readPrefetchCards(region, limit);
  }
  private updateCameraState(next: CanvasCamera): void {
    const zoom = this.capture ? next.zoom : Math.max(0.02, Math.min(4, next.zoom));
    this.cameraStyleChanged ||=
      zoom < 0.15 !== this.camera.zoom < 0.15 || zoom < 0.3 !== this.camera.zoom < 0.3;
    this.camera = { x: next.x, y: next.y, zoom };
  }
  setCamera(next: CanvasCamera): void {
    this.scene.cancelCamera();
    if (next.x === this.camera.x && next.y === this.camera.y && next.zoom === this.camera.zoom)
      return;
    const zoomChanged = next.zoom !== this.camera.zoom;
    this.updateCameraState(next);
    const styleChanged = this.cameraStyleChanged;
    this.refreshCamera(styleChanged);
    this.cameraStyleChanged = false;
    if (zoomChanged) {
      if (!styleChanged) this.selectionProjection.drawSelection(this.camera.zoom);
      this.redrawGuides();
    }
  }
  animateCamera(camera: CanvasCamera, durationMs = 320): void {
    this.scene.fly(this.readCamera(), camera, durationMs);
  }
  finishTransitions(ids?: readonly CanvasCardId[]): void {
    this.scene.finish(ids);
    this.bitmaps.finishTransitions(ids);
    this.notify?.({ kind: 'preview-changed' });
  }
  readDisplayPosition(id: CanvasCardId): CanvasPoint | null {
    const view = this.views.get(id);
    return view ? { x: view.container.x, y: view.container.y } : null;
  }
  readDraggedIds(): readonly CanvasCardId[] {
    return [...this.preview.lifted];
  }
  isMoving(): boolean {
    return this.dragOriginals.size > 0 || this.scene.isMoving();
  }
  private projectSceneMotion(
    ids: readonly CanvasCardId[],
    opacityChanged: boolean,
    cameraChanged: boolean
  ): void {
    if (opacityChanged) this.spatial.setTranslucent(this.scene.translucentIds());
    if (ids.length)
      this.spatial.updateCards(
        ids.flatMap(id => {
          const card = this.cards.get(id);
          return card ? [card] : [];
        })
      );
    if (ids.length || opacityChanged || cameraChanged) {
      this.refreshCamera(this.cameraStyleChanged, false, true);
      this.cameraStyleChanged = false;
      if (ids.length) this.lines.preview(ids, this.cards);
      this.selectionProjection.drawSelection(this.camera.zoom);
      this.redrawGuides();
    }
    this.mapLabels.invalidate();
    this.updateLabels();
    this.drawing.schedule();
    if (cameraChanged) this.notify?.({ kind: 'camera', camera: this.readCamera() });
    this.notify?.({ kind: 'preview-changed' });
  }

  readCamera(): CanvasCamera {
    return { ...this.camera };
  }
  readRenderStatus(): CanvasRenderStatus {
    return this.drawing.readRenderStatus();
  }
  captureImage(format: 'png' | 'jpeg', quality = 0.9): Promise<string> {
    return this.drawing.captureImage(format, quality);
  }
  readResolution(): number {
    return this.app.renderer.resolution;
  }
  setSelection(ids: readonly CanvasCardId[]): void {
    if (ids.length === this.selected.size && ids.every(id => this.selected.has(id))) return;
    const previous = [...this.selected];
    this.selected.clear();
    ids.forEach(id => this.selected.add(id));
    this.presentation.applySelectionLod([...previous, ...ids]);
    this.titleOrder.refresh();
    this.updateLabels();
    this.lines.setSelection(ids);
    this.repaintSelection();
  }
  readSelection(): readonly CanvasCardId[] {
    return [...this.selected];
  }
  hasBitmap(id: CanvasCardId, key: string): boolean {
    return this.bitmaps.has(id, key);
  }
  setEditingCard(id: CanvasCardId | null): void {
    if (id) this.finishTransitions([id]);
    const previous = this.editingCard;
    this.editingCard = id;
    for (const target of [previous, id]) {
      const view = target ? this.views.get(target) : undefined;
      if (view) this.presentation.updateView(view);
    }
    this.drawing.schedule();
  }
  setSelectionFrame(frame: CanvasSelectionFrame | null): void {
    this.presentation.setEditingFrame(frame);
    this.selectionProjection.setFrame(frame);
    this.repaintSelection();
  }
  setBrush(rectangle: CanvasRectangle | null): void {
    this.selectionProjection.setBrush(rectangle);
    this.repaintSelection();
  }
  setDragPreview(ids: readonly CanvasCardId[], dx: number, dy: number): void {
    const starting = this.preview.place(ids, (card, original) => {
      card.x = original.x + dx;
      card.y = original.y + dy;
    });
    if (this.preview.lift(ids)) this.elements.reorder();
    this.previewChanged(starting);
  }
  /** 改尺寸与拖动共用预览通道：纸面、连线、描边逐帧跟随；正文旧排版裁在纸面内，提交后重排。 */
  setResizePreview(id: CanvasCardId, frame: CanvasRectangle): void {
    this.previewChanged(this.preview.resize(id, frame));
  }
  private previewChanged(starting: boolean): void {
    if (starting) this.titleOrder.refreshCards();
    this.mapLabels.invalidate();
    if (this.camera.zoom < 0.3) this.updateLabels();
    const movingIds = [...this.dragOriginals.keys()];
    this.spatial.updateCards(movingIds.flatMap(id => this.cards.get(id) ?? []));
    this.presentation.projectCards(false);
    this.lines.preview(movingIds, this.cards);
    this.repaintSelection();
    this.notify?.({ kind: 'preview-changed' });
  }
  clearDragPreview(): void {
    const lifted = this.preview.lifted.size > 0;
    this.spatial.updateCards(this.preview.restore(this.elements.targets));
    if (lifted) this.elements.reorder();
    this.titleOrder.refreshCards();
    this.mapLabels.invalidate();
    this.updateLabels();
    this.presentation.projectCards(false);
    this.redrawEdges();
    this.repaintSelection();
    this.notify?.({ kind: 'preview-changed' });
  }

  invalidateBitmaps(): void {
    this.bitmaps.clear();
    this.drawing.schedule();
  }
  setAppearance(next: CanvasAppearance): void {
    if (next.dark !== this.appearance.dark) this.invalidateBitmaps();
    const materialChanged = next.material !== this.appearance.material;
    this.appearance = next;
    if (materialChanged) this.preview.refitClip();
    this.selectionProjection.setAppearance(next);
    this.lines.setAppearance(next);
    this.refreshCamera(true);
  }
  resize(width: number, height: number, resolution?: number, transient = false): void {
    this.width = width;
    this.height = height;
    const capped = this.reduced ? Math.min(1, resolution ?? this.readResolution()) : resolution;
    this.drawing.resize(width, height, capped, transient);
    this.refreshCamera(true);
    this.drawing.drawNow();
  }
  fit(rectangles: readonly CanvasRectangle[]): void {
    const camera = canvasFitCamera(rectangles, { width: this.width, height: this.height });
    if (camera) this.setCamera(camera);
  }

  hitTest(point: CanvasPoint): CanvasCard | null {
    return this.spatial.hitTest(point, card => {
      const view = this.views.get(card.id);
      return view ? sectionScene.hitsCanvasCardView(card, view, point) : false;
    });
  }
  readCard(id: CanvasCardId): CanvasCard | null {
    return this.cards.get(id) ?? null;
  }
  press(event: PointerEvent): void {
    this.interaction.press(event);
  }
  readMissingBitmapRegions(
    id: CanvasCardId,
    key: string,
    regions: readonly CanvasRectangle[],
    resolution: { readonly scale: number; readonly exact: boolean }
  ): readonly CanvasRectangle[] {
    return this.bitmaps.missing(id, key, regions, resolution);
  }
  hitTestEdge(point: CanvasPoint): CanvasEdge | null {
    return this.lines.hitTest(point);
  }
  setSelectedEdge(id: CanvasEdgeId | null): void {
    this.lines.setSelected(id);
    this.drawing.schedule();
  }
  setHoveredCard(id: CanvasCardId | null): void {
    this.lines.setHovered(id);
    this.drawing.schedule();
  }
  setHoveredEdge(id: CanvasEdgeId | null): void {
    this.lines.setHoveredEdge(id);
    this.drawing.schedule();
  }
  readEdgeGeometry(id: CanvasEdgeId) {
    return this.lines.readGeometry(id);
  }
  screenToWorld(point: CanvasPoint): CanvasPoint {
    return canvasScreenToWorld(point, this.camera);
  }
  worldToScreen(point: CanvasPoint): CanvasPoint {
    return canvasWorldToScreen(point, this.camera);
  }
  readStats() {
    return readCanvasKernelStats({
      viewportCards: this.visibleCards().length,
      renderableCards: this.presentation.renderableCards().length,
      rasterCards: this.rasterCards().length,
      cards: this.cards.size,
      edges: this.elements.edges.length,
      renders: this.drawing.readRenderCount(),
      bitmaps: this.bitmaps,
      identities: this.identities,
      scene: this.scene,
      lines: this.lines,
      spatial: this.spatial,
    });
  }
  destroy(): void {
    this.drawing.stop();
    this.scene.dispose();
    this.motionPreference.removeEventListener('change', this.motionChanged);
    this.drawing.dispose(this.interaction.dispose);
    this.invalidateBitmaps();
    clearCanvasKernelState({
      presentation: this.presentation,
      destroyables: [this.identities, this.mapLabels, this.lines, this.preview],
      collections: [this.views, this.retiringViews, this.retiringLabels, this.cards],
    });
    // 下一个 task 再交还：原生 paint 微任务里释放上下文会触发 context-loss 崩溃。
    // 这次任务就是销毁的收尾，不能跟随视图取消。停放槽按打开时取得的项目信号决定去留。
    createTimer().start(() => {
      this.returnApplication(this.app);
      destroyCanvasCardBackgrounds(this.backgrounds);
    }, 0);
  }
}
