import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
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
    readonly width: number,
    readonly height: number
  ) {}
  close(): void {}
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
function setup(card: CanvasCard) {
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
    readRenderCount: () => 0,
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
      readRenders: () => 0,
      readResolution: () => 1,
      readContextLost: () => false,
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
  return { presentation, bitmaps, view };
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
