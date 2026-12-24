import { Container, NineSliceSprite } from 'pixi.js';
import {
  CANVAS_CARD_BACKGROUND_SLICE,
  CANVAS_CARD_SHADOW_BLEED,
  CANVAS_CARD_SHADOW_SLICE,
  CANVAS_SECTION_BACKGROUND_SLICE,
} from './createCanvasCardBackground';
import {
  CANVAS_SECTION_HEADER,
  CANVAS_SECTION_PADDING,
  readCanvasElementText,
  readCanvasCardPalette,
  readCanvasSectionPalette,
  type CanvasCard,
  type CanvasCardId,
  type CanvasRectangle,
  type CanvasTagNames,
} from '../../../../shared';
import { createCanvasCardMarks, updateCanvasCardMarks } from './canvasCardMarks';
import type {
  CanvasKernel,
  CanvasRasterTile,
  CanvasSelectionFrame,
} from '../../definitions/canvasKernel';
import { intersectCanvasRegion } from '../../geometry/canvasVisibleRegions';
import { canvasFitText } from '../../geometry/canvasFitText';
import { canvasTitlePrefix } from '../../geometry/canvasTextGraphemes';
import type { CanvasCardView } from './definitions/canvasCardView';
import { fitCanvasPaperClip } from './canvasPaperClip';
import type { CanvasCardPresentationOptions } from './definitions/canvasCardPresentation';
import type { CanvasIdentityTextStyle } from './definitions/canvasIdentityText';

function identityStyle(card: CanvasCard): CanvasIdentityTextStyle {
  return card.type === 'section' ? 'section' : 'card';
}

/** 卡片的纸面、身份牌与采样回执；不拥有逻辑元素、相机或场景时钟。 */
export class CanvasCardPresentation {
  private exposed: readonly CanvasCard[] = [];
  private exposedIds = new Set<CanvasCardId>();
  private lastOrderedRef: readonly CanvasCard[] | null = null;
  private readonly orderRanks = new Map<CanvasCardId, number>();
  private visibleRegions: ReadonlyMap<CanvasCardId, readonly CanvasRectangle[]> = new Map();
  private documentTitles: ReadonlyMap<string, string> = new Map();
  private thumbnailCards: ReadonlySet<CanvasCardId> = new Set();
  private rasterAwaited: ReadonlySet<CanvasCardId> = new Set();
  private tagNames: CanvasTagNames = new Map();
  private editingFrame: CanvasSelectionFrame | null = null;
  private readonly identityTitles = new Map<string, string>();
  private readonly textTitles = new WeakMap<CanvasCard, string>();
  constructor(private readonly options: CanvasCardPresentationOptions) {}

  displayCards(): CanvasCard[] {
    return this.options.readOrdered().flatMap(card => {
      const display = this.options.cards.get(card.id);
      return display ? [display] : [];
    });
  }
  orderViews(): void {
    const lifted = (view: CanvasCardView) => Number(this.options.context.isLifted(view.card.id));
    const views = [...this.options.retiringViews.values(), ...this.options.views.values()].sort(
      (a, b) =>
        lifted(a) - lifted(b) ||
        (a.card.order < b.card.order ? -1 : a.card.order > b.card.order ? 1 : 0)
    );
    // 分区与卡片各在自己的层里排序，下标按层分别计数。
    const index = new Map<Container, number>();
    for (const view of views) {
      const layer = view.container.parent;
      if (!layer) continue;
      const next = index.get(layer) ?? 0;
      // 已在该位置的不动：Pixi 的 setChildIndex 每次都线性查找下标，逐个调用会让整代重排变成平方级。
      if (layer.children[next] !== view.container) layer.setChildIndex(view.container, next);
      index.set(layer, next + 1);
    }
  }
  /** 分区：圆角染纸底 + 独立发丝描边 + 清晰标题。 */
  private updateSectionView(view: CanvasCardView): void {
    const { card, shadow, background, border, body, label, container } = view;
    const appearance = this.options.context.readAppearance();
    container.visible = this.exposedIds.has(card.id);
    background.texture = this.options.backgrounds.section;
    background.leftWidth =
      background.rightWidth =
      background.topHeight =
      background.bottomHeight =
        CANVAS_SECTION_BACKGROUND_SLICE;
    background.width = card.width;
    background.height = card.height;
    border.visible = true;
    border.texture = appearance.dark
      ? this.options.backgrounds.sectionBorderDark
      : this.options.backgrounds.sectionBorderLight;
    border.leftWidth =
      border.rightWidth =
      border.topHeight =
      border.bottomHeight =
        CANVAS_SECTION_BACKGROUND_SLICE;
    border.width = card.width;
    border.height = card.height;
    shadow.visible = false;
    body.visible = false;
    const palette = readCanvasSectionPalette(
      card.color,
      appearance.dark,
      Boolean(appearance.moonBlue)
    );
    background.tint = palette.fill;
    label.tint = palette.title;
    label.visible = this.identityVisible(card);
    this.options.identities.setActive(label, container.visible && label.visible);
    const bounds = this.identityBounds(card);
    label.position.set(bounds.x, bounds.y);
    view.lodAlpha = 1;
    this.updateMarks(view);
    this.options.applyMotion(view);
  }

  private syncCardSurface(
    view: CanvasCardView,
    activeRect: Pick<CanvasRectangle, 'width' | 'height'>,
    material: 'paper' | 'card',
    dark: boolean
  ): void {
    const { shadow, background, border } = view;
    const bg = this.options.backgrounds;
    // 软件绘图（SwiftShader / llvmpipe）每帧耗时随每张卡画的九宫格层数线性增长：
    // 12000 张时每多一层约多 90ms。缩到 30% 以下投影和发丝边框本来就不到 1 像素，
    // 所以和 CanvasLines 远景隐藏底层连线同一条规则，只画纸面。硬件显卡和导出截图不受影响。
    // 跨过 30% 时 PixiCanvasKernel 会标记镜头样式变化并对全部卡片重跑 updateView，这里不用另外监听缩放。
    const framed = !this.options.reduced || this.options.context.readCamera().zoom >= 0.3;
    background.texture = bg[material];
    background.width = activeRect.width;
    background.height = activeRect.height;
    border.visible = framed;
    border.texture =
      material === 'card'
        ? dark
          ? bg.cardBorderDark
          : bg.cardBorderLight
        : dark
          ? bg.paperBorderDark
          : bg.paperBorderLight;
    border.width = activeRect.width;
    border.height = activeRect.height;
    shadow.visible = framed;
    shadow.texture =
      material === 'card'
        ? dark
          ? bg.shadowDark
          : bg.shadow
        : dark
          ? bg.paperShadowDark
          : bg.paperShadow;
    shadow.width = activeRect.width + CANVAS_CARD_SHADOW_BLEED * 2;
    shadow.height = activeRect.height + CANVAS_CARD_SHADOW_BLEED * 2;
    fitCanvasPaperClip(view, material);
  }

  updateView(view: CanvasCardView): void {
    if (view.card.type === 'section') {
      this.updateSectionView(view);
      return;
    }
    const { card, background, body, label, container } = view;
    const wasVisible = container.visible && body.visible;
    container.visible = this.exposedIds.has(card.id);
    const appearance = this.options.context.readAppearance();
    const activeRect = this.editingFrame?.id === card.id ? this.editingFrame.rectangle : card;
    this.syncCardSurface(view, activeRect, appearance.material, appearance.dark);
    const palette = readCanvasCardPalette(card.color, appearance.dark);
    background.tint = palette.paper;
    // 近景身份牌必须复用纹理；连续缩放不能每个事件重新生成几百张文字纹理。
    // 字形始终烘为白色，纸色/主题通过GPU tint改变深墨；否则500次染纸会重建500张字形纹理。
    label.tint = palette.title;
    const overview =
      !this.keepsThumbnail(card) &&
      this.options.context.readCamera().zoom < 0.3 &&
      appearance.overview === 'titles';
    label.visible = this.identityVisible(card);
    body.visible = !overview && this.options.bitmaps.has(card.id);
    if (this.options.context.readEditingCard() === card.id) body.visible = false;
    this.options.identities.setActive(label, container.visible && label.visible);
    if (!wasVisible && container.visible && body.visible) {
      view.visibleAfterRender = this.options.context.readRenders();
      view.firstVisibleAfterRender = this.options.context.readRenders();
    }
    const bounds = this.identityBounds(card);
    label.position.set(bounds.x, bounds.y);
    // 地图标题以屏幕排版框避让；卡片远景淡影不参与标题优先序。
    view.lodAlpha = this.lodAlpha(card.id);
    this.updateMarks(view);
    this.options.applyMotion(view);
  }
  private lodAlpha(id: CanvasCardId): number {
    const far = this.options.context.readCamera().zoom < 0.15;
    return far && !this.options.context.selected.has(id) ? 0.6 : 1;
  }
  /** 选中变化只改远景淡化，不重投影整张卡；规则与 updateView 是同一条。 */
  applySelectionLod(ids: readonly CanvasCardId[]): void {
    for (const id of ids) {
      const view = this.options.views.get(id);
      if (!view) continue;
      view.lodAlpha = this.lodAlpha(id);
      this.options.applyMotion(view);
    }
  }
  /** 卡片带状态或标签时才建标记；名称、尺寸、主题或缩放档变了才重画。 */
  private updateMarks(view: CanvasCardView): void {
    const { card } = view;
    if (!view.marks && !card.status && !card.tags?.length) return;
    if (!view.marks) {
      view.marks = createCanvasCardMarks();
      view.container.addChild(view.marks.container);
    }
    updateCanvasCardMarks(view.marks, {
      card,
      names: this.tagNames,
      zoom: this.options.context.readCamera().zoom,
      dark: this.options.context.readAppearance().dark,
      dpr: this.options.context.readResolution(),
    });
  }
  setEditingFrame(frame: CanvasSelectionFrame | null): void {
    const previousId = this.editingFrame?.id ?? null;
    this.editingFrame = frame;
    for (const id of new Set([previousId, frame?.id ?? null])) {
      if (!id) continue;
      const view = this.options.views.get(id);
      if (view) this.updateView(view);
    }
  }
  setTagNames(names: CanvasTagNames): void {
    this.tagNames = names;
    for (const view of this.options.views.values()) this.updateMarks(view);
    this.options.schedule();
  }
  identityVisible(card: CanvasCard): boolean {
    const overview =
      !this.keepsThumbnail(card) &&
      this.options.context.readCamera().zoom < 0.3 &&
      this.options.context.readAppearance().overview === 'titles';
    return (
      this.options.context.readCamera().zoom >= 0.15 &&
      this.options.context.readEditingCard() !== card.id &&
      !overview &&
      !this.rasterAwaited.has(card.id) &&
      this.titleExposed(card) &&
      // 身份牌只替完全没有正文图的卡说明它是谁。正文图只按可见部分出图，平移、拖卡改变遮挡、
      // 镜头跳转都会露出还没出图的条块；这时图里已有标题，再叠身份牌会和它错开几像素叠成粗字，
      // 补片一到又撤掉，看起来就是标题闪粗。所以新露出的条块先露纸面等补片，不按“盖没盖满”判断；
      // 改尺寸后旧排版盖不满新纸面也是同一情形。
      !this.options.bitmaps.has(card.id)
    );
  }
  private identityBounds(card: CanvasCard): CanvasRectangle {
    if (card.type === 'section')
      return {
        x: CANVAS_SECTION_PADDING,
        y: 14,
        width: Math.max(1, card.width - CANVAS_SECTION_PADDING * 2),
        height: Math.min(CANVAS_SECTION_HEADER - 14, card.height),
      };
    const x = Math.min(14, card.width / 8),
      y = Math.min(12, card.height / 8);
    return { x, y, width: card.width - x * 2, height: card.height - y * 2 };
  }
  identityTitle(card: CanvasCard): string {
    const source =
      canvasTitlePrefix(this.title(card), 120) ||
      (card.type === 'image'
        ? this.options.text.imageTitle()
        : card.type === 'section'
          ? this.options.text.sectionTitle()
          : this.options.text.blankTitle());
    const style = identityStyle(card),
      width = this.identityBounds(card).width,
      key = `${style}:${width}:${source}`,
      existing = this.identityTitles.get(key);
    if (existing !== undefined) return existing;
    if (this.identityTitles.size >= 4096) this.identityTitles.clear();
    const fitted = canvasFitText(source, text => this.options.measureIdentity(style, text), width);
    this.identityTitles.set(key, fitted);
    return fitted;
  }
  private titleExposed(card: CanvasCard): boolean {
    const region = this.identityBounds(card);
    if (region.height < 18) return false;
    return this.readVisibleCardRegions(card.id).some(
      visible => intersectCanvasRegion(region, visible) !== null
    );
  }
  title(card: CanvasCard): string {
    if (card.type === 'document')
      return this.documentTitles.get(card.data.documentId) ?? this.options.text.documentTitle();
    const cached = this.textTitles.get(card);
    if (cached !== undefined) return cached;
    const value = readCanvasElementText(card);
    this.textTitles.set(card, value);
    return value;
  }

  createView(card: CanvasCard): CanvasCardView {
    const container = new Container();
    const shadow = new NineSliceSprite({
      texture: this.options.backgrounds.shadow,
      leftWidth: CANVAS_CARD_SHADOW_SLICE,
      rightWidth: CANVAS_CARD_SHADOW_SLICE,
      topHeight: CANVAS_CARD_SHADOW_SLICE,
      bottomHeight: CANVAS_CARD_SHADOW_SLICE,
    });
    shadow.position.set(-CANVAS_CARD_SHADOW_BLEED);
    const background = new NineSliceSprite({
      texture: this.options.backgrounds[this.options.context.readAppearance().material],
      leftWidth: CANVAS_CARD_BACKGROUND_SLICE,
      rightWidth: CANVAS_CARD_BACKGROUND_SLICE,
      topHeight: CANVAS_CARD_BACKGROUND_SLICE,
      bottomHeight: CANVAS_CARD_BACKGROUND_SLICE,
    });
    const border = new NineSliceSprite({
      texture: this.options.backgrounds.cardBorderLight,
      leftWidth: CANVAS_CARD_BACKGROUND_SLICE,
      rightWidth: CANVAS_CARD_BACKGROUND_SLICE,
      topHeight: CANVAS_CARD_BACKGROUND_SLICE,
      bottomHeight: CANVAS_CARD_BACKGROUND_SLICE,
    });
    border.visible = false;
    const body = new Container();
    body.visible = false;
    const label = this.options.identities.create(this.identityTitle(card), identityStyle(card));
    container.addChild(shadow, background, body, border, label);
    (card.type === 'section' ? this.options.sectionLayer : this.options.layer).addChild(container);
    const view: CanvasCardView = {
      card,
      container,
      shadow,
      background,
      border,
      body,
      label,
      visibleAfterRender: this.options.context.readRenders(),
      firstVisibleAfterRender: this.options.context.readRenders(),
      rasterScope: undefined,
      lodAlpha: 1,
      paperClip: null,
      marks: null,
    };
    return view;
  }
  /** 与 createView 对应：释放身份牌和显示对象；位图与视图表由调用方处理。 */
  destroyView(view: CanvasCardView): void {
    this.options.identities.remove(view.label);
    view.container.destroy({ children: true, texture: false, context: true });
  }
  setRasterScope(id: CanvasCardId, scope: string): void {
    const view = this.options.views.get(id);
    if (!view || view.rasterScope === scope) return;
    // 授权世代改变不是采样升级，旧封面和标签不能在新世代继续淡出。
    view.rasterScope = scope;
    this.options.bitmaps.remove(id);
    this.options.schedule();
  }
  readSettledRaster(id: CanvasCardId): ReturnType<CanvasKernel['readSettledRaster']> {
    const card = this.options.cards.get(id);
    return card
      ? this.options.bitmaps.readSettled(id, { x: 0, y: 0, width: card.width, height: card.height })
      : null;
  }
  readRasterReceipt(
    id: CanvasCardId,
    key: string
  ): {
    readonly acceptedAfterRender: number;
    readonly firstPresented: boolean;
    readonly rendered: boolean;
  } | null {
    const accepted = this.options.bitmaps.readReceipt(id, key),
      view = this.options.views.get(id);
    if (accepted === null || !view) return null;
    const acceptedAfterRender = Math.max(accepted.acceptedAfterRender, view.visibleAfterRender);
    const visible =
      !this.options.context.readContextLost() &&
      view.container.visible &&
      view.body.visible &&
      view.container.alpha > 0;
    // 首显只认可新层alpha真正大于0后完成的draw；alpha0首帧及仅上传纹理均不能作证。
    const firstPresented =
      visible &&
      accepted.firstVisibleAfterRender !== null &&
      this.options.context.readRenders() >
        Math.max(accepted.firstVisibleAfterRender, view.firstVisibleAfterRender);
    return {
      acceptedAfterRender,
      firstPresented,
      rendered:
        visible &&
        !this.options.bitmaps.isFading(id) &&
        !this.options.hasMotion(id) &&
        this.options.context.readRenders() > acceptedAfterRender,
    };
  }
  setBitmap(id: CanvasCardId, revision: number, key: string, bitmap: ImageBitmap): boolean {
    const card = this.options.cards.get(id);
    if (!card) {
      bitmap.close();
      return false;
    }
    return this.setRasterTiles(id, revision, key, [
      {
        bitmap,
        scale: bitmap.width / card.width,
        x: 0,
        y: 0,
        width: card.width,
        height: card.height,
      },
    ]);
  }
  setRasterTiles(
    id: CanvasCardId,
    revision: number,
    key: string,
    tiles: readonly CanvasRasterTile[]
  ): boolean {
    const card = this.options.cards.get(id);
    const view = this.options.views.get(id);
    const { readDestroyed, readContextLost } = this.options.context;
    // 丢失期间出的图多半是空白，也没有地方上传；恢复后重新出。
    if (!card || !view || card.revision !== revision || readDestroyed() || readContextLost()) {
      tiles.forEach(tile => tile.bitmap.close());
      return false;
    }
    return this.options.bitmaps.install(id, key, tiles, view.body);
  }
  keepsThumbnail(card: CanvasCard): boolean {
    return card.type === 'image' || this.thumbnailCards.has(card.id);
  }
  setDocumentTitles(titles: ReadonlyMap<string, string>): void {
    const changed = new Set<string>();
    for (const [id, title] of this.documentTitles) if (titles.get(id) !== title) changed.add(id);
    for (const [id, title] of titles) if (this.documentTitles.get(id) !== title) changed.add(id);
    if (!changed.size) return;
    this.documentTitles = new Map(titles);
    let mapChanged = false,
      sceneChanged = false;
    // 逐条授权元数据返回时只更新对应身份牌，不能为一张标题重新裁切2500份文本。
    for (const views of [this.options.views, this.options.retiringViews])
      for (const [id, view] of views) {
        if (view.card.type !== 'document' || !changed.has(view.card.data.documentId)) continue;
        this.options.identities.setText(view.label, this.identityTitle(view.card));
        sceneChanged ||= view.container.visible && view.label.visible;
        mapChanged ||= this.options.mapLabels.dependsOnTitle(id);
      }
    // 优先序不随标题变化，但拟合宽度会影响避让；已量宽的隐藏候选也可能因改短重新露出。
    if (mapChanged) {
      this.options.mapLabels.invalidate();
      this.options.updateLabels();
    }
    if (mapChanged || sceneChanged) this.options.schedule();
  }
  setRasterAwaited(ids: ReadonlySet<CanvasCardId>): void {
    const changed = [...this.rasterAwaited, ...ids].filter(
      id => this.rasterAwaited.has(id) !== ids.has(id)
    );
    this.rasterAwaited = new Set(ids);
    for (const id of changed) {
      const view = this.options.views.get(id);
      if (view) this.updateView(view);
    }
    if (changed.length) this.options.schedule();
  }
  setThumbnailCards(ids: ReadonlySet<CanvasCardId>): void {
    const changed = new Set<CanvasCardId>();
    for (const id of this.thumbnailCards) if (!ids.has(id)) changed.add(id);
    for (const id of ids) if (!this.thumbnailCards.has(id)) changed.add(id);
    if (!changed.size) return;
    const mapChanged = [...changed].some(id => !ids.has(id) || this.options.mapLabels.hasLabel(id));
    this.thumbnailCards = new Set(ids);
    // 缩略偏好不改变位置或遮挡；仅重投影变化卡的正文/身份牌可见性。
    for (const id of changed) {
      const view = this.options.views.get(id);
      if (view) this.updateView(view);
    }
    this.options.refreshTitleOrder();
    if (mapChanged) {
      this.options.mapLabels.invalidate();
      this.options.updateLabels();
    }
    this.options.schedule();
  }

  private readOrderRanks(): ReadonlyMap<CanvasCardId, number> {
    const ordered = this.options.readOrdered();
    if (this.lastOrderedRef !== ordered) {
      this.lastOrderedRef = ordered;
      this.orderRanks.clear();
      for (let index = 0; index < ordered.length; index++)
        this.orderRanks.set(ordered[index].id, index);
    }
    return this.orderRanks;
  }

  private readViewport(): CanvasRectangle {
    const camera = this.options.context.readCamera();
    return {
      x: -camera.x / camera.zoom,
      y: -camera.y / camera.zoom,
      width: this.options.context.readWidth() / camera.zoom,
      height: this.options.context.readHeight() / camera.zoom,
    };
  }

  private shouldTouchBitmap(card: CanvasCard): boolean {
    return (
      this.options.context.readCamera().zoom >= 0.3 ||
      this.options.context.readAppearance().overview === 'thumbnails' ||
      this.keepsThumbnail(card)
    );
  }

  projectCards(styleChanged: boolean): void {
    const viewport = this.readViewport();
    const projection = this.options.spatial.project(viewport);
    if (projection !== this.visibleRegions) {
      this.visibleRegions = projection;
      this.options.maskChanged();
    }
    const previousExposedIds = this.exposedIds;
    const ranks = this.readOrderRanks();
    const exposed: CanvasCard[] = [];
    const nextExposedIds = new Set<CanvasCardId>();
    for (const id of this.visibleRegions.keys()) {
      const card = this.options.cards.get(id);
      if (card && this.readCardRegionsInViewport(id, viewport).length) {
        exposed.push(card);
        nextExposedIds.add(id);
      }
    }
    exposed.sort((a, b) => (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0));
    this.exposed = exposed;
    this.exposedIds = nextExposedIds;
    if (styleChanged) {
      this.syncAllViews();
      return;
    }
    this.syncExposedViews(previousExposedIds, nextExposedIds);
  }

  private syncAllViews(): void {
    for (const view of this.options.views.values()) {
      this.updateView(view);
      if (view.container.visible && this.shouldTouchBitmap(view.card))
        this.options.bitmaps.touch(view.card.id);
      this.options.identities.setActive(view.label, view.container.visible && view.label.visible);
    }
  }

  private syncExposedViews(
    previousExposedIds: ReadonlySet<CanvasCardId>,
    nextExposedIds: ReadonlySet<CanvasCardId>
  ): void {
    for (const id of previousExposedIds) {
      if (nextExposedIds.has(id)) continue;
      const view = this.options.views.get(id);
      if (!view) continue;
      view.container.visible = false;
      this.options.identities.setActive(view.label, false);
    }
    for (const id of nextExposedIds) {
      const view = this.options.views.get(id);
      if (!view) continue;
      const wasVisible = view.container.visible;
      view.container.visible = true;
      if (!wasVisible) {
        view.visibleAfterRender = this.options.context.readRenders();
        view.firstVisibleAfterRender = this.options.context.readRenders();
      }
      view.label.visible = this.identityVisible(view.card);
      this.updateMarks(view);
      if (this.shouldTouchBitmap(view.card)) this.options.bitmaps.touch(view.card.id);
      this.options.identities.setActive(view.label, view.label.visible);
    }
  }
  private visible(card: CanvasCard): boolean {
    return (
      card.x * this.options.context.readCamera().zoom + this.options.context.readCamera().x <=
        this.options.context.readWidth() &&
      (card.x + card.width) * this.options.context.readCamera().zoom +
        this.options.context.readCamera().x >=
        0 &&
      card.y * this.options.context.readCamera().zoom + this.options.context.readCamera().y <=
        this.options.context.readHeight() &&
      (card.y + card.height) * this.options.context.readCamera().zoom +
        this.options.context.readCamera().y >=
        0
    );
  }
  visibleCards(): readonly CanvasCard[] {
    return this.options.readOrdered().flatMap(entry => {
      const card = this.options.cards.get(entry.id);
      return card && this.visible(card) ? [card] : [];
    });
  }
  /** 分区没有正文或媒体内容，只画底色和标题，不进入内容与位图管线。 */
  renderableCards(): readonly CanvasCard[] {
    return this.exposed.filter(card => card.type !== 'section');
  }
  rasterCards(): readonly CanvasCard[] {
    const cards = this.renderableCards();
    return this.options.context.readAppearance().overview === 'thumbnails' ||
      this.options.context.readCamera().zoom >= 0.3
      ? cards
      : cards.filter(card => this.keepsThumbnail(card));
  }
  readVisibleCardRegions(id: CanvasCardId): readonly CanvasRectangle[] {
    return this.readCardRegionsInViewport(id, this.readViewport());
  }
  readUnoccludedCardRegions(id: CanvasCardId): readonly CanvasRectangle[] {
    return this.readCardRegionsInViewport(id, null);
  }
  readPrefetchCards(region: CanvasRectangle, limit: number): readonly CanvasCard[] {
    return this.options.spatial.queryUnoccludedCards(region, this.exposedIds, limit);
  }
  private readCardRegionsInViewport(
    id: CanvasCardId,
    viewport: CanvasRectangle | null
  ): readonly CanvasRectangle[] {
    const card = this.options.cards.get(id);
    if (!card) return [];
    const regions = this.visibleRegions.get(id);
    if (!regions?.length) return [];
    const view = this.options.views.get(id);
    if (!view) return [];
    const scale = view.container.scale.x,
      bounds = {
        x: view.container.x,
        y: view.container.y,
        width: card.width * scale,
        height: card.height * scale,
      };
    const result: CanvasRectangle[] = [];
    for (const region of regions) {
      const visible = viewport ? intersectCanvasRegion(region, viewport) : region;
      if (!visible) continue;
      const part = intersectCanvasRegion(visible, bounds);
      if (part)
        result.push({
          x: (part.x - bounds.x) / scale,
          y: (part.y - bounds.y) / scale,
          width: part.width / scale,
          height: part.height / scale,
        });
    }
    return result;
  }
  readRegions(): ReadonlyMap<CanvasCardId, readonly CanvasRectangle[]> {
    return this.visibleRegions;
  }
  clearTitles(): void {
    this.identityTitles.clear();
  }
  destroyBackgrounds(): void {
    const bg = this.options.backgrounds;
    for (const texture of [
      bg.section,
      bg.sectionBorderLight,
      bg.sectionBorderDark,
      bg.paper,
      bg.paperBorderLight,
      bg.paperBorderDark,
      bg.paperShadow,
      bg.paperShadowDark,
      bg.card,
      bg.cardBorderLight,
      bg.cardBorderDark,
      bg.shadow,
      bg.shadowDark,
    ])
      texture.destroy(true);
  }
}
