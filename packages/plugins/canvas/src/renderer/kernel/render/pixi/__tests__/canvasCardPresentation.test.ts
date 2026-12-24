import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture, type TextureSource } from 'pixi.js';
import { CanvasCardSchema, type CanvasCard, type CanvasCardId } from '../../../../../shared';
import { DEFAULT_CANVAS_KERNEL_TEXT } from '../../../definitions/canvasKernelText';
import { CanvasSpatialProjection } from '../../../geometry/CanvasSpatialProjection';
import { CanvasCardPresentation } from '../CanvasCardPresentation';
import { CanvasMapLabels } from '../CanvasMapLabels';
import { CanvasSceneMotion } from '../CanvasSceneMotion';
import { createCanvasCardTextureCaches } from '../createCanvasCardTextureCaches';
import type { CanvasCardView } from '../definitions/canvasCardView';

const source = { kind: 'user', conversationId: null, runId: null };
const note = CanvasCardSchema.parse({
  id: 'c1',
  type: 'text',
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: source,
  updatedBy: source,
  createdAt: 0,
  updatedAt: 0,
  x: 0,
  y: 0,
  width: 200,
  height: 140,
  parentId: null,
  data: { contentVersion: 1, content: { type: 'doc', content: [] } },
});

// 测试环境没有浏览器位图；Pixi 按 instanceof ImageBitmap 识别正文图来源，给它一个同形的类。
class TestImageBitmap implements ImageBitmap {
  constructor(
    public width: number,
    public height: number
  ) {}
  close(): void {
    this.width = this.height = 0;
  }
}

// 远景标题层构造时要一块2D画布；这里不画远景，只给它一个空上下文。
beforeEach(() => {
  vi.stubGlobal('ImageBitmap', TestImageBitmap);
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ setTransform() {}, clearRect() {} }),
    }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// 真实的卡片投影、位图缓存、身份牌图集与遮挡投影；只把相机和视口固定在100%、整卡可见。
function setup(card: CanvasCard, upload: (source: TextureSource) => void = () => {}) {
  const context = { lost: false, renders: 0 };
  const views = new Map<CanvasCardId, CanvasCardView>(),
    cards = new Map([[card.id, card]]),
    spatial = new CanvasSpatialProjection(),
    scene = new CanvasSceneMotion({
      removed() {},
      complete() {},
      project() {},
      appeared() {},
      camera() {},
    });
  spatial.setCards([card]);
  const { bitmaps, identities } = createCanvasCardTextureCaches({
    textureBudgetBytes: 64 * 1024 * 1024,
    bitmapBudgetBytes: 64 * 1024 * 1024,
    upload,
    readRenderCount: () => context.renders,
    requestDraw() {},
    changed() {},
  });
  const presentation = new CanvasCardPresentation({
    text: DEFAULT_CANVAS_KERNEL_TEXT,
    backgrounds: {
      section: Texture.WHITE,
      sectionBorderLight: Texture.WHITE,
      sectionBorderDark: Texture.WHITE,
      paper: Texture.WHITE,
      paperBorderLight: Texture.WHITE,
      paperBorderDark: Texture.WHITE,
      paperShadow: Texture.WHITE,
      paperShadowDark: Texture.WHITE,
      card: Texture.WHITE,
      cardBorderLight: Texture.WHITE,
      cardBorderDark: Texture.WHITE,
      shadow: Texture.WHITE,
      shadowDark: Texture.WHITE,
    },
    measureIdentity: (_style, text) => text.length * 15,
    context: {
      readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
      readWidth: () => 800,
      readHeight: () => 600,
      readAppearance: () => ({ dark: false, material: 'paper', overview: 'titles' }),
      selected: new Set(),
      readEditingCard: () => null,
      isLifted: () => false,
      readRenders: () => context.renders,
      readResolution: () => 1,
      readContextLost: () => context.lost,
      readDestroyed: () => false,
    },
    reduced: false,
    layer: new Container(),
    sectionLayer: new Container(),
    bitmaps,
    identities,
    mapLabels: new CanvasMapLabels(),
    views,
    retiringViews: new Map(),
    cards,
    spatial,
    readOrdered: () => [card],
    maskChanged() {},
    hasMotion: () => false,
    applyMotion: view => scene.apply(view),
    refreshTitleOrder() {},
    updateLabels() {},
    schedule() {},
  });
  const view = presentation.createView(card);
  views.set(card.id, view);
  presentation.projectCards(true);
  return { presentation, bitmaps, view, context };
}

it('卡片只出过上半截正文时，露出的下半截先露纸面等补片，不在图上叠标题身份牌', () => {
  const { presentation, bitmaps, view } = setup(note);
  // 还没有任何正文图：身份牌说明这是哪张卡。
  expect(view.label.visible).toBe(true);

  // 上次只看到卡片上半截（例如它在视口下边缘），正文图只有这一条；现在整张卡都露出来了。
  const bitmap = new TestImageBitmap(200, 70);
  bitmaps.install(
    note.id,
    'body',
    [{ bitmap, scale: 1, x: 0, y: 0, width: 200, height: 70 }],
    view.body
  );
  presentation.projectCards(true);
  // 图里已有标题，再叠身份牌会错开几像素读成粗字；下半截仍列为缺片，等补片到达。
  expect(view.body.visible).toBe(true);
  expect(view.label.visible).toBe(false);
  expect(
    bitmaps.missing(note.id, 'body', presentation.readVisibleCardRegions(note.id), {
      scale: 1,
      exact: false,
    })
  ).toEqual([{ x: 0, y: 70, width: 200, height: 70 }]);

  // 授权世代变化撤下正文图后，卡片又回到没有图的状态，身份牌回来。
  presentation.setRasterScope(note.id, 'next-scope');
  presentation.projectCards(true);
  expect(view.label.visible).toBe(true);
});

it('原图先上传再关掉：占用与覆盖照旧，不能再读回，也不会被 Pixi 当成久未使用而卸载', () => {
  const uploaded: number[] = [];
  const { bitmaps, view } = setup(note, source => uploaded.push(source.resource.width));
  const frame = { x: 0, y: 0, width: 200, height: 140 },
    resolution = { scale: 2, exact: false };
  const upper = new TestImageBitmap(400, 140),
    lower = new TestImageBitmap(400, 140);
  bitmaps.install(
    note.id,
    'body',
    [{ bitmap: upper, scale: 2, x: 0, y: 0, width: 200, height: 70 }],
    view.body
  );
  bitmaps.install(
    note.id,
    'body',
    [{ bitmap: lower, scale: 2, x: 0, y: 70, width: 200, height: 70 }],
    view.body
  );
  expect(bitmaps.readSettled(note.id, frame)?.tiles).toHaveLength(2);
  const held = bitmaps.readStats();
  expect(held.bitmapSourceBytes).toBe(held.bitmapBytes);

  bitmaps.closeSources(note.id);
  // 上传时原图还开着；先关再传，纹理里就只有空白。
  expect(uploaded).toEqual([400, 400]);
  expect([upper.width, lower.width]).toEqual([0, 0]);
  expect(bitmaps.readStats()).toMatchObject({
    bitmapBytes: held.bitmapBytes,
    bitmapSourceBytes: 0,
  });
  expect(bitmaps.missing(note.id, 'body', [frame], resolution)).toEqual([]);
  expect(bitmaps.readSettled(note.id, frame)).toBeNull();
  for (const child of view.body.children)
    if (child instanceof Sprite) expect(child.texture.source.autoGarbageCollect).toBe(false);

  // 换成别的档位、清空时，占用归零，已经关掉的原图不再处理。
  bitmaps.clear();
  expect(bitmaps.readStats()).toMatchObject({ bitmapBytes: 0, bitmapSourceBytes: 0 });
});

it('只盖住一部分、高低两档并存、还在淡入时都读不回整卡，补齐同一档并淡完才行', () => {
  const { bitmaps, view, context } = setup(note);
  const frame = { x: 0, y: 0, width: 200, height: 140 };
  const half = (scale: number, y: number) =>
    bitmaps.install(
      note.id,
      'body',
      [{ bitmap: new TestImageBitmap(200 * scale, 70 * scale), scale, x: 0, y, width: 200, height: 70 }],
      view.body
    );
  half(2, 0);
  expect(bitmaps.readSettled(note.id, frame)).toBeNull();
  // 缩小后下半张补了低倍片：整张卡已经有图可看，但不是同一档。
  half(1, 70);
  expect(bitmaps.missing(note.id, 'body', [frame], { scale: 1, exact: false })).toEqual([]);
  expect(bitmaps.readSettled(note.id, frame)).toBeNull();
  context.renders++;
  half(2, 70);
  expect(bitmaps.isFading(note.id)).toBe(true);
  expect(bitmaps.readSettled(note.id, frame)).toBeNull();
  bitmaps.finishTransitions([note.id]);
  expect(bitmaps.readSettled(note.id, frame)?.tiles).toHaveLength(2);
});

it('图形上下文丢失期间送来的图不接收，直接关掉', () => {
  const { presentation, bitmaps, context } = setup(note);
  context.lost = true;
  const bitmap = new TestImageBitmap(200, 140);
  expect(presentation.setBitmap(note.id, note.revision, 'body', bitmap)).toBe(false);
  expect(bitmap.width).toBe(0);
  expect(bitmaps.has(note.id)).toBe(false);
});

it('被高倍图替下、还在淡出的旧图也算在原图占用里，淡出结束才扣掉', () => {
  const { bitmaps, view, context } = setup(note);
  const install = (scale: number) =>
    bitmaps.install(
      note.id,
      'body',
      [
        {
          bitmap: new TestImageBitmap(200 * scale, 140 * scale),
          scale,
          x: 0,
          y: 0,
          width: 200,
          height: 140,
        },
      ],
      view.body
    );
  const low = 200 * 140 * 4,
    high = low * 4;
  install(1);
  // 画过一帧才算见过旧图，替换时才有淡出。
  context.renders++;
  install(2);
  expect(bitmaps.readStats()).toMatchObject({
    retiringTiles: 1,
    bitmapBytes: low + high,
    bitmapSourceBytes: low + high,
  });
  bitmaps.finishTransitions([note.id]);
  expect(bitmaps.readStats()).toMatchObject({ retiringTiles: 0, bitmapSourceBytes: high });
  bitmaps.closeSources(note.id);
  expect(bitmaps.readStats()).toMatchObject({ bitmapBytes: high, bitmapSourceBytes: 0 });
});
