import { Application, Container, Graphics, NineSliceSprite, Rectangle, Sprite, Texture } from 'pixi.js';
import { createPixiCanvasKernel } from '../../src/renderer/kernel';
import { CANVAS_CARD_BACKGROUND_SLICE, CANVAS_CARD_SHADOW_BLEED, CANVAS_CARD_SHADOW_SLICE, createCanvasCardBackground, createCanvasCardBorder,
  createCanvasCardShadow } from '../../src/renderer/kernel/render/pixi/createCanvasCardBackground';
import { createCanvasPlainTextDocument, readCanvasCardCssPalette, type CanvasCamera } from '../../src/shared';
import { createVisibleUpdateFixture } from './visibleUpdateFixture';
import type { MapLabelPlacementEvidence } from './mapLabelPlacementDefinitions';
import { readCanvasVisualSampling } from './visualSampling';

async function placement(kind: string, titles: readonly string[], positions: readonly { x: number; y: number }[], camera: CanvasCamera, width: number, height: number) {
  const host = document.createElement('div'); host.style.cssText = `width:${width}px;height:${height}px`; document.body.append(host);
  const kernel = await createPixiCanvasKernel({ host, width, height, resolution: 2, renderingMode: 'capture' });
  const referenceApp = new Application(); let referenceTexture: Texture | undefined, referenceInitialized = false;
  const frameTextures: Texture[] = [];
  try {
    const base = createVisibleUpdateFixture('text');
    // 跨格小夹具缩窄纸面，避免整卡互遮改变背景；标题锚点和同面积优先序保持固定。
    const cards = titles.map((title, index) => ({ ...base[index], ...positions[index], width: kind === 'map-placement-cross' ? 32 : 240, height: 120,
      data: { ...base[index].data, content: createCanvasPlainTextDocument(title) } }));
    const before = kernel.readStats().renders; kernel.setElements(cards); kernel.setCamera(camera);
    const start = performance.now();
    while (kernel.readStats().renders <= before || kernel.readStats().sceneTransitions || kernel.readStats().cameraTransition) {
      if (performance.now() - start > 5000) throw new Error('map_placement_actual_draw_timeout');
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    const rawKernelImage = await kernel.captureImage('png'), resolution = kernel.readResolution();
    await referenceApp.init({ width, height, resolution, antialias: true, autoStart: false, preference: 'webgl', backgroundAlpha: 0 });
    referenceInitialized = true;
    const decoded = new Image(); decoded.src = rawKernelImage; await decoded.decode();
    if (decoded.naturalWidth !== Math.round(width * resolution) || decoded.naturalHeight !== Math.round(height * resolution)) throw new Error('map_placement_kernel_sampling_mismatch');
    // 原输出已是不透明浅灰底。独立参考重现固定纸面采样，不能叠白掩盖越出纸面的字形AA差异。
    referenceApp.stage.addChild(new Graphics().rect(0, 0, width, height).fill(0xf2f3ee));
    // 纸面外框直接取产品的三张贴图（投影、纸面、发丝边）并按内核同样的次序与九宫格切片摆放，参照不手抄外观数值；
    // 被验收的标题仍由下面独立的 2D 文字画出。内核未设外观时用纸张材质、浅色。
    const shadowTexture = createCanvasCardShadow('paper'), paperTexture = createCanvasCardBackground('paper'), borderTexture = createCanvasCardBorder('paper', false);
    frameTextures.push(shadowTexture, paperTexture, borderTexture);
    const slice = (texture: Texture, size: number) => new NineSliceSprite({ texture, leftWidth: size, rightWidth: size, topHeight: size, bottomHeight: size });
    const world = new Container({ isRenderGroup: true }); world.position.set(camera.x, camera.y); world.scale.set(camera.zoom); referenceApp.stage.addChild(world);
    for (const card of cards) {
      const shadow = slice(shadowTexture, CANVAS_CARD_SHADOW_SLICE), sheet = slice(paperTexture, CANVAS_CARD_BACKGROUND_SLICE), border = slice(borderTexture, CANVAS_CARD_BACKGROUND_SLICE);
      const view = new Container(); view.position.set(card.x, card.y); view.addChild(shadow, sheet, border); world.addChild(view);
      shadow.position.set(-CANVAS_CARD_SHADOW_BLEED); shadow.width = card.width + CANVAS_CARD_SHADOW_BLEED * 2; shadow.height = card.height + CANVAS_CARD_SHADOW_BLEED * 2;
      sheet.width = border.width = card.width; sheet.height = border.height = card.height;
    }
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d'); if (!context) throw new Error('map_placement_reference_context_missing');
    context.font = '13px system-ui'; context.textBaseline = 'top'; context.fillStyle = readCanvasCardCssPalette('white', false).title;
    if (titles.some(title => title.length > 18 || context.measureText(title).width > 140)) throw new Error('map_placement_reference_requires_known_unfitted_titles');
    // 独立oracle：线性扫全部纸面，取锚点右侧、与标题行上下相交的最近一张，标题截在它左边缘前4px，裁尾不加省略号、至少留一字。
    const lineHeight = 13 * 1.2, papers = cards.map(card => ({ x: card.x * camera.zoom + camera.x, y: card.y * camera.zoom + camera.y, height: card.height * camera.zoom }));
    const fitBefore = (title: string, limit: number) => {
      const graphemes = Array.from(new Intl.Segmenter().segment(title), part => part.segment); let text = title;
      while (graphemes.length > 1 && context.measureText(text).width > limit) { graphemes.pop(); text = graphemes.join(''); }
      return text;
    };
    const candidates = cards.map((card, index) => {
      const x = papers[index].x + 2, y = papers[index].y + 2;
      const right = Math.min(Infinity, ...papers.filter(other => other.x > x && other.y < y + lineHeight && other.y + other.height > y).map(other => other.x));
      const title = fitBefore(titles[index], Math.min(140, right - 4 - x));
      return { id: card.id, title, column: index % 4, bounds: { x, y, width: context.measureText(title).width, height: lineHeight } };
    });
    const accepted: typeof candidates = [];
    // 独立小夹具oracle只做逐对矩形判断，不读取production collision、fitting或Kernel私有字段。
    for (const row of candidates) if (!accepted.some(other => row.bounds.x < other.bounds.x + other.bounds.width
      && row.bounds.x + row.bounds.width > other.bounds.x && row.bounds.y < other.bounds.y + other.bounds.height
      && row.bounds.y + row.bounds.height > other.bounds.y)) accepted.push(row);
    if (kind === 'map-placement-cross' && (accepted.length !== 2 || accepted[0].id !== cards[0].id || accepted[1].id !== cards[2].id)) throw new Error('map_placement_cross_reference_degenerated');
    referenceTexture = Texture.from(canvas); const referenceSprite = new Sprite(referenceTexture); referenceApp.stage.addChild(referenceSprite);
    const renderReference = async (missingColumn?: number) => {
      context.clearRect(0, 0, width, height);
      for (const row of accepted) if (row.column !== missingColumn) context.fillText(row.title, row.bounds.x, row.bounds.y);
      referenceSprite.texture.source.update(); referenceApp.render();
      return referenceApp.renderer.extract.base64({ target: referenceApp.stage, frame: new Rectangle(0, 0, width, height), resolution });
    };
    // 固定删首列；首个优先标题必有期望墨迹，真实重叠造成其它列合理隐藏不能被当成损坏。
    const reference = await renderReference(), missingColumn = 0;
    if (!accepted.some(row => row.column === missingColumn)) throw new Error('map_placement_missing_column_negative_has_no_expected_ink');
    const missingColumnImage = await renderReference(missingColumn);
    const labelPlacement: MapLabelPlacementEvidence = { qualification: 'full-kernel-system-font-map-placement', camera,
      sampling: { ...readCanvasVisualSampling(kernel, 'capture'), mapCanvasDensity: 1, referenceCanvasDensity: 1 },
      candidates, expectedIds: accepted.map(row => row.id),
      stats: kernel.readStats(), missingColumn, missingColumnImage, rawKernelImage };
    return { kind, expected: accepted.map(row => row.title).join('\n'), image: rawKernelImage, reference, mode: 'ink',
      region: { x: 0, y: 0, width: decoded.naturalWidth, height: decoded.naturalHeight }, labelPlacement };
  } finally {
    referenceTexture?.destroy(true); for (const texture of frameTextures) texture.destroy(true);
    if (referenceInitialized) referenceApp.destroy(true, { children: true, texture: false });
    kernel.destroy(); host.remove();
  }
}

/** 固定原四列case与跨格case；合理可见数与右邻截短都由真实字体的独立oracle产生，不预写60全显。 */
export async function collectCanvasMapPlacementPixels() {
  const sixty = Array.from({ length: 60 }, (_, index) => `[主题${'ABCD'[index % 4]}] 条目${index + 1}`);
  const camera = { x: 40, y: 131.18644067796612, zoom: 0.2796610169491525 };
  const crossCamera = { x: 0, y: 0, zoom: 0.25 };
  const measure = document.createElement('canvas').getContext('2d'); if (!measure) throw new Error('map_placement_measure_context_missing');
  measure.font = '13px system-ui'; const firstWidth = measure.measureText('优先').width;
  // .25是2的幂，已测文字右边缘可经世界坐标精确往返，右邻截短的边界不引入额外epsilon。
  // 第三张纸面左缘落在“优先”标题之内：首张标题被它截短，自己仍在首张截短后的标题右侧显示；贴边不算重叠由碰撞索引单测覆盖。
  return [await placement('map-placement-60', sixty, sixty.map((_, index) => ({ x: index % 4 * 320, y: Math.floor(index / 4) * 160 })), camera, 1400, 900),
    await placement('map-placement-cross', ['优先', '跨格碰撞', '贴边'],
      // 屏幕x140加原160padding恰为索引格边300；139/141分别来自相邻格。
      [{ x: (141 - 2) * 4, y: 40 }, { x: (139 - 2) * 4, y: 40 }, { x: (141 + firstWidth - 2) * 4, y: 40 }], crossCamera, 400, 160)];
}
