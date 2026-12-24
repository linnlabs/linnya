import { createTimer } from '@linnya/renderer-ui';
import { nextTick } from 'vue';
import type {
  CanvasCamera,
  CanvasCard,
  CanvasCardId,
  CanvasPoint,
  CanvasRectangle,
} from '@plugin/canvas/shared';
import {
  cardRasterKey,
  createHtmlCardRasterizer,
  createLatestRasterQueue,
  splitCardRasterRegions,
  type RasterQueueResult,
} from '../capabilities/textRasterization';
import {
  createCanvasCardRasterBatch,
  chooseCanvasRasterBatchSize,
  type CanvasCardRasterInput,
  type CanvasCardRasterOutput,
} from '../features/cardRendering';
import type {
  CanvasRasterReadiness,
  CanvasRasterReadinessCard,
  CanvasRasterDemand,
  CanvasRasterIdentity,
  CanvasRasterFrame,
  CanvasRasterPending,
  CanvasRasterPresentationOptions,
} from '../definitions/canvasRasterPresentation';
import { createCanvasRasterCadence } from '../functions/createCanvasRasterCadence';
import { prioritizeCanvasRasterCards } from '../functions/prioritizeCanvasRasterCards';
import {
  quantizeCanvasRasterRegions,
  resolveCanvasPrefetchViewport,
} from '../functions/quantizeCanvasRasterRegions';
import { canvasUserMessage } from '../features/localization';
import { CANVAS_CARD_FACE_STYLE_VERSION } from '../features/cardRendering';

const NO_EXTERNAL_CONTENT = { scope: '', revision: '' };
const IDLE_ATLAS_SHRINK_MS = 1500;
const PREFETCH_MAX_CARDS = 6;
const PREFETCH_PIXEL_BUDGET = 4_000_000;
/** 记住的卡面用的位图键；正式出图的键都以出图环境开头，不会与它相同，所以总会重新出图。 */
const REMEMBERED_KEY = 'remembered';
/**
 * 统一几何采样阶梯：常规浏览段（0.3x–1.0x）按 0.5/1/2 倍整档跨越，近景放大段按 3/4/6/8 细分控显存，
 * 既保证 50%/100%/150%/200%/400%（含 DPR 1/2）精确命中，又大幅减少连续放大过程中的反复跨档失效，
 * 同时消除 40→41 卡全屏换档与 1120px 3× 显存膨胀，并保留缩放途中鼠标附近优先渐进补清与 120ms 淡入。
 */
const CANVAS_RASTER_SCALE_TIERS = [0.5, 1, 2, 3, 4, 6, 8] as const;

export function resolveCanvasRasterTierScale(targetScale: number): number {
  const safe = Math.max(0.5, targetScale);
  for (const tier of CANVAS_RASTER_SCALE_TIERS) {
    if (safe <= tier * 1.0001) return tier;
  }
  return CANVAS_RASTER_SCALE_TIERS[CANVAS_RASTER_SCALE_TIERS.length - 1];
}

/** 可见内容的派生投影；正文/相机/主题都由各owner提供，不另存一份正文。 */
export function createCanvasRasterPresentation(options: CanvasRasterPresentationOptions) {
  return new CanvasRasterPresentation(options);
}

class CanvasRasterPresentation {
  private readonly rasterizer;
  private readonly queue;
  private readonly queueCapacity;
  private readonly cadence;
  private readonly atlasShrink = createTimer();
  private priority = new Map<CanvasCardId, number>();
  private pointer: CanvasPoint | null = null;
  private readonly pending = new Map<CanvasCardId, CanvasRasterPending>();
  private readonly preciseCards = new Map<CanvasCardId, string>();
  private readonly preparingEdits = new Map<CanvasCardId, Promise<'ready' | 'unavailable'>>();
  private readonly failed = new Map<CanvasCardId, string>();
  // 正显示着上次记住的卡面、还没等到正式图的卡。
  private readonly recalled = new Map<CanvasCardId, { portable: string; scale: number }>();
  // 记住的卡面还在读盘、解码或等确认可见的卡；内核据此先不显示身份牌。
  private readonly awaiting = new Set<CanvasCardId>();
  private awaited = '';
  private readonly descriptors = new WeakMap<CanvasCard, string>();
  private disposed = false;
  private pump = false;
  private cachedFontKey: string | null = null;
  private fontObserver: MutationObserver | null = null;
  private lastCamera: CanvasCamera | null = null;
  private prefetchRegion: CanvasRectangle | null = null;
  private prefetchIds = new Set<CanvasCardId>();
  private refreshes = 0;
  private maximumRefreshMs = 0;
  private requestedTiles = 0;
  private requestedPixels = 0;
  private subPixelTiles = 0;
  private readonly pointerChanged = (event: MouseEvent) => {
    this.pointer = { x: event.offsetX, y: event.offsetY };
    if (event.type === 'pointermove' && event.buttons) this.cadence.move();
  };
  private readonly pointerLeft = () => {
    this.pointer = null;
  };
  private readonly visibilityChanged = () => {
    // 隐藏只停普通补图；详情/编辑正在等的精确图保留，回到前台后继续完成。
    // 窗口被遮挡或切桌面都会短暂隐藏，若一并取消，详情会误判精确图不可用。
    if (this.suspended()) this.cancelPending(id => !this.preparingEdits.has(id));
    else this.refresh();
  };
  private readonly graphicsLost = () => {
    // 在途的多半画不完，画完也可能是空白，全部作废。正在等精确图的打开动作按“拿不到”继续；
    // 准备标记一并清掉，否则恢复后重新出图时会跳过那张卡。
    this.cancelPending();
    this.preparingEdits.clear();
  };
  private readonly graphicsRestored = () => {
    // 显卡卡死时出图会先超时失败，随后显卡进程才被结束：这不是内容的问题，恢复后都再试一次。
    this.failed.clear();
    this.refresh();
  };
  constructor(private readonly options: CanvasRasterPresentationOptions) {
    this.rasterizer = createHtmlCardRasterizer({ host: options.host });
    this.cadence = createCanvasRasterCadence(() => this.refresh());
    this.queue = createLatestRasterQueue<CanvasCardRasterInput, CanvasCardRasterOutput>({
      batchSize: 64,
      executeBatch: createCanvasCardRasterBatch({
        rasterizer: this.rasterizer,
        createContent: options.createContent,
      }),
      readBatchSize: inputs =>
        chooseCanvasRasterBatchSize(inputs, this.cadence.moving() || options.kernel.isMoving()),
      disposeResult: output => {
        if (output.kind === 'ready') for (const tile of output.tiles) tile.bitmap.close();
      },
    });
    this.queueCapacity = this.queue.readStats().capacity;
    options.memory?.connect({
      readSettled: id => options.kernel.readSettledRaster(id),
      closeSource: id => options.kernel.closeRasterSource(id),
      hasCard: id => options.kernel.readCard(id) !== null,
      changed: () => this.schedule(),
    });
    options.host.ownerDocument.addEventListener('visibilitychange', this.visibilityChanged);
    options.kernel.canvas.addEventListener('pointermove', this.pointerChanged, true);
    options.kernel.canvas.addEventListener('wheel', this.pointerChanged, {
      capture: true,
      passive: true,
    });
    options.kernel.canvas.addEventListener('pointerleave', this.pointerLeft);
    // 内核先于这里登记同样的事件：丢失时它已拒收新图，恢复时贴图已重建、可以接新图。
    options.kernel.canvas.addEventListener('webglcontextlost', this.graphicsLost);
    options.kernel.canvas.addEventListener('webglcontextrestored', this.graphicsRestored);
    this.installFontObserver();
  }
  private installFontObserver(): void {
    if (typeof MutationObserver === 'undefined') return;
    const clearFont = () => {
      this.cachedFontKey = null;
    };
    const observer = new MutationObserver(clearFont);
    const doc = this.options.host.ownerDocument;
    if (doc.documentElement) observer.observe(doc.documentElement, { attributes: true });
    if (doc.body) observer.observe(doc.body, { attributes: true });
    observer.observe(this.options.host, { attributes: true });
    this.fontObserver = observer;
  }
  /** 窗口隐藏，或图形上下文丢失后还没恢复：出了图也没处放。 */
  private suspended(): boolean {
    if (this.options.kernel.readRenderStatus().phase === 'restoring') return true;
    return (
      this.options.suspendWhenHidden !== false &&
      this.options.host.ownerDocument.visibilityState === 'hidden'
    );
  }
  private cancelPending(include: (id: CanvasCardId) => boolean = () => true): void {
    for (const id of [...this.pending.keys()])
      if (include(id)) {
        this.queue.cancel(id);
        this.pending.delete(id);
      }
  }
  private scope(card: CanvasCard): string {
    return (this.options.readContentIdentity?.(card) ?? NO_EXTERNAL_CONTENT).scope;
  }
  private descriptor(card: CanvasCard): string {
    const existing = this.descriptors.get(card);
    if (existing) return existing;
    // 移动递增revision但不改变正文；染纸改变深墨，因此颜色必须入键。
    const value = JSON.stringify([card.type, card.width, card.height, card.color, card.data]);
    this.descriptors.set(card, value);
    return value;
  }
  private schedule(): void {
    if (this.pump || this.disposed) return;
    // 合并同批位图回执，在视图更新后读取宿主字体和卡面需求，不把 DOM 读取放入绘制帧。
    this.pump = true;
    void nextTick(() => {
      this.pump = false;
      this.refresh();
    });
  }
  private identity(card: CanvasCard, frame: CanvasRasterFrame): CanvasRasterIdentity {
    const camera = this.options.kernel.readCamera(),
      pixelRatio = this.options.kernel.readResolution();
    const appearance = this.options.readAppearance();
    const screenWidth = card.width * camera.zoom * pixelRatio;
    const content = this.descriptor(card),
      external = this.options.readContentIdentity?.(card) ?? NO_EXTERNAL_CONTENT;
    const base =
      cardRasterKey({
        revision: 0,
        theme: appearance.dark ? 'dark' : 'light',
        dpr: pixelRatio,
        material: 'body',
        lod: 0,
        font: `${frame.font}/14/1.58`,
        style: CANVAS_CARD_FACE_STYLE_VERSION,
        uiScale: 1,
      }) + content;
    const baseKey = `${base}${external.scope}:${external.revision}`;
    const exact = JSON.stringify(['exact', screenWidth]),
      exactKey = baseKey + exact,
      focused = this.preciseCards.get(card.id);
    if (focused && focused !== exactKey) this.preciseCards.delete(card.id);
    // 只有进入正文编辑（prepareEditing）或已钉住的精确编辑卡走 exact；常规浏览与缩放统一走几何采样阶梯，
    // 缩小直接复用高档位图，放大跨档继续沿用鼠标附近优先补图。
    const precise = frame.precise ?? focused === exactKey;
    const scale = precise
      ? camera.zoom * pixelRatio
      : resolveCanvasRasterTierScale(camera.zoom * pixelRatio);
    const physicalWidth = precise ? screenWidth : card.width * scale;
    const key = precise ? exactKey : baseKey + 'bucket';
    return {
      card,
      key,
      content,
      base,
      portable: base + external.revision + (precise ? exact : 'bucket'),
      scale,
      precise,
      dark: appearance.dark,
      physicalWidth,
    };
  }
  private demand(card: CanvasCard, frame: CanvasRasterFrame): CanvasRasterDemand {
    return this.missing(this.identity(card, frame));
  }
  private missing(identity: CanvasRasterIdentity): CanvasRasterDemand {
    const { card, key, scale, precise, physicalWidth } = identity;
    const visible = this.options.kernel.readVisibleCardRegions(card.id);
    const rawMissing = this.options.kernel.readMissingBitmapRegions(card.id, key, visible, {
      scale,
      exact: precise,
    });
    const quantized =
      !rawMissing.length || precise
        ? rawMissing
        : this.options.kernel.readMissingBitmapRegions(
            card.id,
            key,
            quantizeCanvasRasterRegions({
              missing: rawMissing,
              unoccluded: this.options.kernel.readUnoccludedCardRegions?.(card.id) ?? visible,
              scale,
            }),
            { scale, exact: false }
          );
    const regions = splitCardRasterRegions(quantized, scale);
    return { ...identity, jobKey: key + physicalWidth + JSON.stringify(regions), regions };
  }
  private accept(demand: CanvasRasterDemand): boolean {
    const pending = this.pending.get(demand.card.id);
    if (this.failed.get(demand.card.id) === demand.key || !demand.regions.length) return false;
    // 相机/遮挡改变的是需求区域，不是卡内正文。保留同内容同采样的在途片，
    // 接纳后只补最新缺片；否则每个pointer都会丢弃仍正确的paint结果并重复排版。
    if (pending?.contentKey === demand.key && pending.scale === demand.scale) return false;
    if (this.pending.has(demand.card.id)) {
      this.queue.cancel(demand.card.id);
      this.pending.delete(demand.card.id);
    }
    return true;
  }
  private enqueue(demand: CanvasRasterDemand): Promise<boolean> {
    this.atlasShrink.cancel();
    for (const region of demand.regions) {
      this.requestedTiles++;
      this.requestedPixels +=
        Math.ceil(region.width * demand.scale) * Math.ceil(region.height * demand.scale);
      if (Math.min(region.width, region.height) * demand.scale < 0.001) this.subPixelTiles++;
    }
    const completion: Promise<boolean> = this.queue
      .enqueue(demand.card.id, {
        card: demand.card,
        scale: demand.scale,
        dark: demand.dark,
        regions: demand.regions,
      })
      .then(result => this.complete(demand, result, job));
    const job: CanvasRasterPending = {
      key: demand.jobKey,
      contentKey: demand.key,
      scale: demand.scale,
      completion,
    };
    this.pending.set(demand.card.id, job);
    return completion;
  }
  private canInstallCompleted(current: CanvasCard | null, demand: CanvasRasterDemand): boolean {
    if (!current) return false;
    const active =
      this.options.kernel.readVisibleCardRegions(current.id).length > 0 ||
      this.prefetchIds.has(current.id);
    if (!active) return false;
    return (
      this.identity(current, { count: 1, font: this.fontKey(), precise: demand.precise }).key ===
      demand.key
    );
  }
  private complete(
    demand: CanvasRasterDemand,
    result: RasterQueueResult<CanvasCardRasterOutput>,
    job: CanvasRasterPending
  ): boolean {
    let installed = false;
    if (this.pending.get(demand.card.id) === job) this.pending.delete(demand.card.id);
    if (result.status === 'ready' && result.value.kind === 'ready') {
      const current = this.options.kernel.readCard(demand.card.id);
      if (current && this.canInstallCompleted(current, demand)) {
        installed = this.options.kernel.setRasterTiles(
          current.id,
          current.revision,
          demand.key,
          result.value.tiles
        );
        if (installed) this.settle(demand);
      } else for (const tile of result.value.tiles) tile.bitmap.close();
    } else if (result.status === 'failed') this.fail(demand, result.error);
    else if (result.status === 'ready' && result.value.kind === 'failed')
      this.fail(demand, result.value.error);
    if (result.status === 'ready') this.schedule();
    if (!this.disposed && this.pending.size === 0)
      this.atlasShrink.start(() => this.rasterizer.shrinkAtlas?.(), IDLE_ATLAS_SHRINK_MS);
    return installed;
  }
  private isVerifiedReusableRecall(
    identity: CanvasRasterIdentity,
    remembered: { readonly portable: string; readonly scale: number }
  ): boolean {
    const { card } = identity;
    if (card.type === 'document' || identity.precise) return false;
    if ((this.options.readReferences?.(card).length ?? 0) > 0) return false;
    if (this.options.readContentLoading?.(card)) return false;
    return remembered.portable === identity.portable && remembered.scale >= identity.scale;
  }
  /**
   * 先画上次记住的卡面；引用了外部文档的卡，正式内容照常重新出图。记住的画面只在引用的文档都确认仍可见后才给出，
   * 所以已删除、移出项目或插件停用的文档不会闪出旧内容。
   */
  private recall(identity: CanvasRasterIdentity): void {
    const { memory, kernel } = this.options,
      card = identity.card;
    this.awaiting.delete(card.id);
    if (!memory?.remembers(card.id)) return;
    const visible = this.options.readReferencesVisible?.(card) ?? null;
    if (visible === false) {
      memory.forget(card.id);
      return;
    }
    const remembered = memory.recall(card.id, identity.base, visible === true);
    if (remembered === 'pending') this.awaiting.add(card.id);
    if (!remembered || remembered === 'pending') return;
    // 无外部文档引用的自包含卡（文字/图片卡）：内容、环境、采样档均已核验完全一致时直接复用为正式位图，
    // 跳过切回画布时的重复 HTML 光栅；带文档引用的卡仍保留正式预览复核与无缝替换合同。
    const verifiedReusable = this.isVerifiedReusableRecall(identity, remembered);
    const installed = kernel.setRasterTiles(
      card.id,
      card.revision,
      verifiedReusable ? identity.key : REMEMBERED_KEY,
      [
        {
          bitmap: remembered.bitmap,
          x: 0,
          y: 0,
          width: card.width,
          height: card.height,
          scale: remembered.scale,
        },
      ]
    );
    if (!installed) return;
    // 直接当正式图用的卡面本来就是读出来的记录，不会再读回。
    if (verifiedReusable) kernel.closeRasterSource(card.id);
    else this.recalled.set(card.id, remembered);
  }
  private publishAwaiting(visible: readonly CanvasCard[]): void {
    if (!this.options.memory) return;
    const ids = new Set(visible.map(card => card.id));
    for (const id of this.awaiting)
      if (!ids.has(id) || !this.options.memory.remembers(id)) this.awaiting.delete(id);
    const next = [...this.awaiting].sort().join();
    if (next === this.awaited) return;
    this.awaited = next;
    this.options.kernel.setRasterAwaited(new Set(this.awaiting));
  }
  private settle(demand: CanvasRasterDemand): void {
    const id = demand.card.id,
      recalled = this.recalled.get(id);
    this.recalled.delete(id);
    // 正式图与记住的卡面内容、采样都相同时直接替换：两张相同的画面叠化，中途会整体变淡一下。
    // 内容或采样变了才保留淡入。
    if (recalled?.portable === demand.portable && recalled.scale === demand.scale)
      this.options.kernel.finishRasterFade(id);
    const { memory } = this.options;
    if (memory)
      memory.settled(id, {
        key: demand.key,
        base: demand.base,
        portable: demand.portable,
        scale: demand.scale,
        pixels: demand.card.width * demand.card.height * demand.scale ** 2,
        references: this.options.readReferences?.(demand.card) ?? [],
      });
    else this.options.kernel.closeRasterSource(id);
  }
  private fail(demand: CanvasRasterDemand, error: unknown): void {
    this.failed.set(demand.card.id, demand.key);
    // 出图失败的卡不再等旧画面，让身份牌回来说明这是哪张卡。
    this.options.memory?.dismiss(demand.card.id);
    this.options.reportFailure(canvasUserMessage(error));
  }
  private reconcileInterest(
    visible: readonly CanvasCard[],
    prefetch: readonly CanvasCard[]
  ): boolean {
    const ids = new Set(visible.map(card => card.id));
    const prefetchIds = new Set(prefetch.map(card => card.id));
    this.prefetchIds = prefetchIds;
    for (const card of visible) this.options.kernel.setRasterScope(card.id, this.scope(card));
    for (const card of prefetch) this.options.kernel.setRasterScope(card.id, this.scope(card));
    for (const id of this.pending.keys())
      if (!ids.has(id) && !prefetchIds.has(id) && !this.preparingEdits.has(id)) {
        this.queue.cancel(id);
        this.pending.delete(id);
      }
    for (const id of this.preciseCards.keys()) if (!ids.has(id)) this.preciseCards.delete(id);
    if (this.cadence.paused(visible.length, this.options.kernel.readRenderStatus().limited)) {
      this.prefetchIds.clear();
      for (const id of this.pending.keys())
        if (!this.preparingEdits.has(id)) {
          this.queue.cancel(id);
          this.pending.delete(id);
        }
      return false;
    }
    return true;
  }
  private readPrefetchCandidates(camera: CanvasCamera): readonly CanvasCard[] {
    const prev = this.lastCamera;
    if (!prev || prev.x !== camera.x || prev.y !== camera.y || prev.zoom !== camera.zoom) {
      this.prefetchRegion = resolveCanvasPrefetchViewport({
        previous: prev,
        current: camera,
        width: this.options.kernel.canvas.clientWidth,
        height: this.options.kernel.canvas.clientHeight,
      });
      this.lastCamera = { ...camera };
    } else if (!this.cadence.moving()) {
      this.prefetchRegion = null;
    }
    if (!this.prefetchRegion || camera.zoom < 0.3) return [];
    return this.options.kernel.readPrefetchCards?.(this.prefetchRegion, PREFETCH_MAX_CARDS) ?? [];
  }
  private enqueuePrefetch(
    prefetch: readonly CanvasCard[],
    visibleCount: number,
    font: string
  ): void {
    if (!prefetch.length || this.pending.size >= this.queueCapacity) return;
    let remainingPixels = PREFETCH_PIXEL_BUDGET;
    for (const card of prefetch) {
      if (this.pending.size >= this.queueCapacity || remainingPixels <= 0) break;
      if (this.preparingEdits.has(card.id) || this.options.readContentLoading?.(card)) continue;
      const identity = this.identity(card, { count: visibleCount, font });
      const tile: CanvasRectangle = {
        x: 0,
        y: 0,
        width: Math.min(512, card.width),
        height: Math.min(512, card.height),
      };
      const regions = splitCardRasterRegions(
        this.options.kernel.readMissingBitmapRegions(card.id, identity.key, [tile], {
          scale: identity.scale,
          exact: false,
        }),
        identity.scale
      );
      if (!regions.length) continue;
      const pixels = regions.reduce(
        (sum, region) =>
          sum +
          Math.ceil(region.width * identity.scale) * Math.ceil(region.height * identity.scale),
        0
      );
      if (pixels > remainingPixels) continue;
      const demand: CanvasRasterDemand = {
        ...identity,
        jobKey: identity.key + identity.physicalWidth + JSON.stringify(regions),
        regions,
      };
      if (!this.accept(demand)) continue;
      remainingPixels -= pixels;
      void this.enqueue(demand);
    }
  }
  private prioritized(visible: readonly CanvasCard[]): readonly CanvasCard[] {
    if (this.cadence.reorder() || visible.some(card => !this.priority.has(card.id))) {
      this.priority = prioritizeCanvasRasterCards(
        visible,
        id => this.options.kernel.readVisibleCardRegions(id),
        this.pointer ? this.options.kernel.screenToWorld(this.pointer) : null
      );
    }
    const prioritized = visible
      .slice()
      .sort(
        (a, b) => (this.priority.get(a.id) ?? Infinity) - (this.priority.get(b.id) ?? Infinity)
      );
    this.queue.prioritize([
      ...this.preparingEdits.keys(),
      ...prioritized.map(card => card.id),
      ...this.prefetchIds,
    ]);
    return prioritized;
  }
  refresh(): void {
    if (this.disposed || this.suspended()) return;
    const started = performance.now(),
      camera = this.options.kernel.readCamera();
    this.cadence.observe(camera, this.options.kernel.readResolution());
    const visible = this.options.kernel.rasterCards();
    const prefetch = this.readPrefetchCandidates(camera);
    if (!this.reconcileInterest(visible, prefetch)) return;
    const font = this.fontKey(),
      prioritized = this.prioritized(visible);
    for (const card of prioritized) {
      if (this.preparingEdits.has(card.id)) continue;
      const identity = this.identity(card, { count: visible.length, font });
      this.recall(identity);
      // 一批卡的DOM是串行准备的：把还在读预览的卡放进去，同批已就绪的卡都得陪它等到最慢的那张。
      // 它读完会发内容通知再走到这里；详情/编辑要的精确图不受此限，仍直接等读取。
      if (this.options.readContentLoading?.(card)) continue;
      const demand = this.missing(identity);
      if (!this.accept(demand)) continue;
      // 不能把几百张可见卡反复冲入64槽队列；完成一个任务后再补下一张。
      if (this.pending.size >= this.queueCapacity) break;
      void this.enqueue(demand);
    }
    this.enqueuePrefetch(prefetch, visible.length, font);
    this.publishAwaiting(visible);
    this.refreshes++;
    this.maximumRefreshMs = Math.max(this.maximumRefreshMs, performance.now() - started);
  }
  private readLiveFontKey(): string {
    const style = getComputedStyle(this.options.host);
    const value = `${style.fontFamily}/${style.getPropertyValue('-webkit-font-smoothing')}`;
    this.cachedFontKey = value;
    return value;
  }
  private fontKey(): string {
    return this.cachedFontKey ?? this.readLiveFontKey();
  }
  prepareEditing(id: CanvasCardId): Promise<'ready' | 'unavailable'> {
    const existing = this.preparingEdits.get(id);
    if (existing) return existing;
    const preparation = this.prepareExact(id);
    this.preparingEdits.set(id, preparation);
    const release = () => {
      if (this.preparingEdits.get(id) === preparation) this.preparingEdits.delete(id);
    };
    void preparation.then(release, release);
    return preparation;
  }
  private async prepareExact(id: CanvasCardId): Promise<'ready' | 'unavailable'> {
    if (this.disposed || this.suspended()) return 'unavailable';
    const card = this.options.kernel.readCard(id);
    if (!card || !this.options.kernel.readVisibleCardRegions(id).length) return 'unavailable';
    this.options.kernel.setRasterScope(id, this.scope(card));
    const demand = this.demand(card, { count: 1, font: this.readLiveFontKey(), precise: true });
    if (!demand.regions.length) {
      this.preciseCards.set(id, demand.key);
      return 'ready';
    }
    if (this.failed.get(id) === demand.key) return 'unavailable';
    const existing = this.pending.get(id);
    if (existing?.key === demand.jobKey) {
      this.queue.prioritize([id]);
      return this.pinPrepared(demand, await existing.completion);
    }
    if (existing) {
      this.queue.cancel(id);
      this.pending.delete(id);
    }
    // 单卡进入编辑优先于远处补图，但仍保留同一全局有界队列和结果所有权。
    if (this.pending.size >= this.queueCapacity) {
      const first = this.pending.keys().next();
      if (!first.done) {
        this.queue.cancel(first.value);
        this.pending.delete(first.value);
      }
    }
    const preparation = this.enqueue(demand);
    this.queue.prioritize([id]);
    return this.pinPrepared(demand, await preparation);
  }
  private pinPrepared(demand: CanvasRasterDemand, installed: boolean): 'ready' | 'unavailable' {
    if (!installed) return 'unavailable';
    // 精确图在DOM编辑器接管前不能又被普通队列降回档位；离开视口或环境改变即释放。
    this.preciseCards.set(demand.card.id, demand.key);
    return 'ready';
  }
  readReadiness(ids: readonly CanvasCardId[]): CanvasRasterReadiness {
    if (this.disposed)
      return {
        cards: ids.map(
          (id): CanvasRasterReadinessCard => ({
            id,
            revision: null,
            mode: 'outside',
            status: 'not_required',
          })
        ),
        complete: false,
        precisionSettling: false,
        suspended: true,
      };
    const targets = new Set(this.options.kernel.rasterCards().map(card => card.id));
    const frame = { count: targets.size, font: this.fontKey() };
    const cards = ids.map(id => this.readCardReadiness(id, targets, frame));
    const visible = cards.filter(card => card.mode !== 'outside');
    const precisionSettling = false;
    const suspended = this.disposed || this.suspended();
    return {
      cards,
      precisionSettling,
      suspended,
      complete:
        !suspended &&
        !precisionSettling &&
        visible.length > 0 &&
        visible.every(card => card.mode === 'body' && card.status === 'ready'),
    };
  }
  private readCardReadiness(
    id: CanvasCardId,
    targets: ReadonlySet<CanvasCardId>,
    frame: CanvasRasterFrame
  ): CanvasRasterReadinessCard {
    const card = this.options.kernel.readCard(id);
    if (!card || !this.options.kernel.readVisibleCardRegions(id).length)
      return { id, revision: card?.revision ?? null, mode: 'outside', status: 'not_required' };
    if (!targets.has(id))
      return { id, revision: card.revision, mode: 'overview', status: 'not_required' };
    if (this.options.kernel.readCamera().zoom < 0.3)
      return { id, revision: card.revision, mode: 'thumbnail', status: 'not_required' };
    const demand = this.demand(card, frame);
    const receipt = this.options.kernel.readRasterReceipt(id, demand.key);
    const body = {
      id,
      revision: card.revision,
      mode: 'body',
      firstPresented: receipt?.firstPresented ?? false,
    } as const;
    if (this.failed.get(id) === demand.key) return { ...body, status: 'failed' };
    if (demand.regions.length) return { ...body, status: 'pending' };
    return { ...body, status: receipt?.rendered ? 'ready' : 'awaiting_draw' };
  }
  retry(): void {
    this.failed.clear();
    this.refresh();
  }
  readStats() {
    return {
      ...this.queue.readStats(),
      failed: this.failed.size,
      refreshes: this.refreshes,
      maximumRefreshMs: this.maximumRefreshMs,
      requestedTiles: this.requestedTiles,
      requestedPixels: this.requestedPixels,
      subPixelTiles: this.subPixelTiles,
    };
  }
  dispose(): void {
    this.disposed = true;
    // 趁内核还在，把还没写盘的卡面读回来。
    this.options.memory?.disconnect();
    this.recalled.clear();
    this.atlasShrink.cancel();
    this.cadence.dispose();
    this.cancelPending();
    this.preciseCards.clear();
    this.priority.clear();
    this.prefetchIds.clear();
    this.prefetchRegion = null;
    this.lastCamera = null;
    this.pointer = null;
    this.fontObserver?.disconnect();
    this.fontObserver = null;
    this.cachedFontKey = null;
    this.options.host.ownerDocument.removeEventListener('visibilitychange', this.visibilityChanged);
    this.options.kernel.canvas.removeEventListener('pointermove', this.pointerChanged, true);
    this.options.kernel.canvas.removeEventListener('wheel', this.pointerChanged, true);
    this.options.kernel.canvas.removeEventListener('pointerleave', this.pointerLeft);
    this.options.kernel.canvas.removeEventListener('webglcontextlost', this.graphicsLost);
    this.options.kernel.canvas.removeEventListener('webglcontextrestored', this.graphicsRestored);
    this.queue.dispose();
    this.rasterizer.dispose();
  }
}

export type { CanvasRasterReadiness } from '../definitions/canvasRasterPresentation';
