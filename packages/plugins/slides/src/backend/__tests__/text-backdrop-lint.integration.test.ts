import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { LayoutSlideNode, PresentationRenderModel } from '@plugin/slides/shared';
import { resolveSlideRasterPixelSize } from '@plugin/slides/shared/slideRasterization';

import { compileFlexInput } from '../codegen/compose/flex-layout/FlexLayoutCompiler';
import { initYoga } from '../codegen/compose/flex-layout/YogaAdapter';
import { buildDeckSpecFromDirectInput } from '../codegen/compose/presentationComposeInput';
import { RenderModelMapper } from '../engine/parser/RenderModelMapper';
import { SpatialAnalyzer } from '../engine/quality/SpatialAnalyzer';
import { applyTextLayoutToRenderModel } from '../engine/text/renderModelTextLayout';
import { PresentationInspectionRuntime, type TextBackdropRenderingDeps } from '../features/presentationInspection';
import { buildInspectionObservation } from '../features/presentationInspection/functions/buildInspectionObservation';
import {
  SlidesPageRasterizationError,
  type PresentationPagePixelsRequest,
} from '../features/presentationPageRasterization';
import { buildToolFeedbackPayload } from '../tools/inspectFeedback/feedbackPayload';

type SlideChild = LayoutSlideNode['children'][number];

const WHITE_PAGE: SlideChild = { _type: 'Shape', position: 'absolute', x: 0, y: 0, width: 10, height: 5.625, fill: '#FFFFFF' };
const CJK = /[　-鿿＀-￯]/;
const analyzer = new SpatialAnalyzer();

/**
 * 走生产链：deck 编译 → RenderModel → 最终排版。
 * 字宽用固定规则（汉字 1em、其他 0.55em），让断行可复算；行高与对齐沿用排版引擎。
 */
function buildModel(slides: SlideChild[][]): PresentationRenderModel {
  const compiled = compileFlexInput({ title: 'backdrop', slides: slides.map((children) => ({ _type: 'Slide', children })) });
  if (!compiled.input) throw new Error(compiled.error);
  const deckSpec = buildDeckSpecFromDirectInput(compiled.input);
  const model = new RenderModelMapper().fromGeneratedDeck('deck', 1, deckSpec.title, deckSpec, { width: 10, height: 5.625 });
  applyTextLayoutToRenderModel(model, {
    getClusterAdvances: (clusters, style) => ({
      source: 'harfbuzz',
      advances: clusters.map((cluster) => (style.fontSizePt / 72) * (CJK.test(cluster) ? 1 : 0.55)),
    }),
  }, { getMetrics: () => undefined });
  return model;
}

/** quality → inspection 正式 finding 准入；不经底图渲染。 */
async function inspect(children: SlideChild[]) {
  const payload = await buildToolFeedbackPayload('deck', 'revision-1', buildModel([children]), new Map(), {
    spatialAnalyzer: { analyzeSpatial: async ({ slideNodes }) => analyzer.analyze([...slideNodes]) },
  });
  return payload.findings;
}

/**
 * 走完整 inspection 编排：规划底图 → 页面光栅化（替身）→ quality → finding 准入 → 给 Agent 的观察文本。
 */
async function inspectWithBackdrops(slides: SlideChild[][], textBackdrops: TextBackdropRenderingDeps) {
  const renderModel = buildModel(slides);
  const runtime = new PresentationInspectionRuntime({
    loadSnapshot: async () => ({ versionId: 'revision-1', renderModel }),
    loadSourceLocations: async () => undefined,
    buildFeedback: (presentationId, versionId, selected, editableTargets, options) => buildToolFeedbackPayload(
      presentationId, versionId, selected, editableTargets, {
        textBackdrops: options.textBackdrops,
        spatialAnalyzer: { analyzeSpatial: async ({ slideNodes }) => analyzer.analyze([...slideNodes]) },
      },
    ),
    textBackdrops,
  });
  return runtime.inspect({ presentationId: 'deck', selection: { kind: 'all' }, maxSlides: 20, includeHeuristics: false });
}

/**
 * 页面光栅化替身：白纸上，把底图里每张图片画成“左半亮、右半暗”的照片。
 * 只认图片和纯色形状，足够验证规划、取样和准入；真实 Konva 渲染由 raster worker smoke 与真机探针覆盖。
 */
function fakeRenderer(photo: { readonly light: readonly [number, number, number]; readonly dark: readonly [number, number, number] }) {
  const requests: PresentationPagePixelsRequest[] = [];
  const renderPagePixels = vi.fn(async (request: PresentationPagePixelsRequest) => {
    requests.push(request);
    const { widthPx, heightPx } = resolveSlideRasterPixelSize(request.profile);
    const slideSize = request.source.renderModel.slideSize;
    const rgba = new Uint8Array(widthPx * heightPx * 4).fill(255);
    for (const node of request.source.renderModel.slides[0].elements) {
      if (node.kind !== 'image') continue;
      const left = Math.round((node.box.x / slideSize.width) * widthPx);
      const right = Math.round(((node.box.x + node.box.w) / slideSize.width) * widthPx);
      const top = Math.round((node.box.y / slideSize.height) * heightPx);
      const bottom = Math.round(((node.box.y + node.box.h) / slideSize.height) * heightPx);
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          const color = x < (left + right) / 2 ? photo.light : photo.dark;
          rgba.set([...color, 255], (y * widthPx + x) * 4);
        }
      }
    }
    return { slideNumber: request.slideNumber, widthPx, heightPx, rgba };
  });
  return { renderPagePixels, requests };
}

function findingsOf<C extends string>(findings: Awaited<ReturnType<typeof inspect>>, code: C) {
  return findings.filter((finding) => finding.code === code);
}

beforeAll(async () => {
  await initYoga();
});

describe('对比度按文字实际压着的颜色判断', () => {
  it('字下先取自身框底，白底白字对照仍报警', async () => {
    const inspectBox = (backgroundColor: string) => inspect([WHITE_PAGE, {
      _type: 'Text', content: 'Markdown', position: 'absolute', x: 1, y: 1, width: 4, height: 1,
      fontSize: 23, color: '#FFFFFF', backgroundColor,
    }]);
    expect(findingsOf(await inspectBox('#512226'), 'text_contrast_low')).toEqual([]);
    expect(findingsOf(await inspectBox('#FFFFFF'), 'text_contrast_low')).toHaveLength(1);
  });

  it('渐变圆柱上的白字不再被当成压在下层白底上', async () => {
    const findings = await inspect([
      WHITE_PAGE,
      {
        _type: 'Shape', position: 'absolute', x: 5, y: 0.5, width: 2.4, height: 0.56,
        fill: { type: 'linear', angle: 0, stops: [
          { color: '#0E3B31', position: 0 }, { color: '#1F6B57', position: 0.5 }, { color: '#0E3B31', position: 1 },
        ] },
      },
      { _type: 'Text', content: 'Markdown', role: 'label', position: 'absolute', x: 5, y: 0.65, width: 2.4, height: 0.28, verticalAlign: 'middle', fontSize: 12, color: '#FFFFFF', textAlign: 'center' },
    ]);
    expect(findingsOf(findings, 'text_contrast_low')).toEqual([]);
  });

  it('文字框比圆形编号大时，仍按圆的颜色判断', async () => {
    const findings = await inspect([
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 8, y: 0.5, width: 0.32, height: 0.32, geometry: 'ellipse', fill: '#1F6B57' },
      { _type: 'Text', content: '1', role: 'label', position: 'absolute', x: 7.9, y: 0.5, width: 0.52, height: 0.32, verticalAlign: 'middle', fontSize: 11, color: '#FFFFFF', textAlign: 'center' },
    ]);
    expect(findingsOf(findings, 'text_contrast_low')).toEqual([]);
  });

  it('浅色渐变上的白字照样报出，底色取字下那一段的颜色', async () => {
    const findings = await inspect([
      WHITE_PAGE,
      {
        _type: 'Shape', position: 'absolute', x: 1, y: 1, width: 4, height: 1,
        fill: { type: 'linear', angle: 0, stops: [{ color: '#FFFFFF', position: 0 }, { color: '#000000', position: 1 }] },
      },
      // 文字只占渐变左半段（白到中灰），整段都看不清。
      { _type: 'Text', content: '左边几乎是白的', position: 'absolute', x: 1, y: 1.2, width: 1.8, height: 0.5, fontSize: 14, color: '#FFFFFF' },
    ]);
    const [finding] = findingsOf(findings, 'text_contrast_low');
    expect(finding?.evidence).toMatchObject({
      kind: 'color_contrast',
      containerInference: 'topmost_shape_under_text',
      backgroundColor: expect.stringMatching(/^#[0-9A-F]{6}$/),
    });
    if (finding?.evidence.kind !== 'color_contrast') throw new Error('expected contrast evidence');
    expect(finding.evidence.contrastRatio).toBeLessThan(1.5);
    expect(finding.evidence.belowThresholdSampleCount).toBe(finding.evidence.sampleCount);
  });

  it('半透明叠层与下层叠色后再判断', async () => {
    const scrim = (opacity: number): SlideChild[] => [
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 1, y: 1, width: 4, height: 1, fill: { color: '#000000', transparency: Math.round((1 - opacity) * 100) } },
      { _type: 'Text', content: '压在半透明黑底上', position: 'absolute', x: 1.2, y: 1.2, width: 3.5, height: 0.5, fontSize: 14, color: '#FFFFFF' },
    ];
    // 20% 黑叠在白底上约为 #CCCCCC，白字对比度约 1.6，看不清。
    const [faint] = findingsOf(await inspect(scrim(0.2)), 'text_contrast_low');
    expect(faint?.evidence).toMatchObject({ kind: 'color_contrast', backgroundColor: '#CCCCCC' });
    // 70% 黑约为 #4D4D4D，白字对比度约 8.4，没问题。
    expect(findingsOf(await inspect(scrim(0.7)), 'text_contrast_low')).toEqual([]);
  });

  it('嵌套卡片按最上层的那张判断', async () => {
    const [finding] = findingsOf(await inspect([
      { _type: 'Shape', position: 'absolute', x: 0, y: 0, width: 10, height: 5.625, fill: '#1F4F8A' },
      { _type: 'Shape', position: 'absolute', x: 0.5, y: 0.5, width: 9, height: 4, fill: '#FFE680' },
      { _type: 'Text', content: 'white on pale yellow', position: 'absolute', x: 1, y: 1, width: 8, height: 0.6, fontSize: 16, color: '#FFFFFF' },
    ]), 'text_contrast_low');
    expect(finding?.evidence).toMatchObject({ kind: 'color_contrast', backgroundColor: '#FFE680' });
  });

  it('不经底图渲染时，照片上的字不猜颜色；没压在任何形状上的字不判', async () => {
    const findings = await inspect([
      { _type: 'Image', src: '/abs/photo.jpg', position: 'absolute', x: 0, y: 0, width: 10, height: 3, fitMode: 'cover' },
      { _type: 'Text', content: '照片上的白字', position: 'absolute', x: 1, y: 1, width: 4, height: 0.5, fontSize: 16, color: '#FFFFFF' },
      { _type: 'Text', content: '页面上的浅字', position: 'absolute', x: 1, y: 4, width: 4, height: 0.5, fontSize: 16, color: '#FAFAFA' },
    ]);
    expect(findingsOf(findings, 'text_contrast_low')).toEqual([]);
  });
});

describe('照片上的字读渲染出的底图判断对比度', () => {
  const PHOTO: SlideChild = { _type: 'Image', src: '/abs/photo.jpg', position: 'absolute', x: 0, y: 0, width: 10, height: 3, fitMode: 'cover' };
  const ON_LIGHT_HALF: SlideChild = { _type: 'Text', content: '亮处的白字', position: 'absolute', x: 1, y: 1, width: 3, height: 0.5, fontSize: 16, color: '#FFFFFF' };
  const ON_DARK_HALF: SlideChild = { _type: 'Text', content: '暗处的白字', position: 'absolute', x: 6, y: 1, width: 3, height: 0.5, fontSize: 16, color: '#FFFFFF' };
  const PHOTO_SLIDE: SlideChild[] = [PHOTO, ON_LIGHT_HALF, ON_DARK_HALF];
  const BRIGHT_LEFT_PHOTO = { light: [236, 236, 236], dark: [32, 32, 32] } as const;
  const noSkips = () => vi.fn();

  it('亮处的白字报出、暗处的不报；同一张照片上的字只画一张底图，图里没有文字', async () => {
    const renderer = fakeRenderer(BRIGHT_LEFT_PHOTO);
    const reportSkipped = noSkips();
    // 第 1 页没有照片，不画；照片在第 2 页，验证选页后的页码对应。
    const result = await inspectWithBackdrops(
      [[WHITE_PAGE, { _type: 'Text', content: '白底黑字', position: 'absolute', x: 1, y: 1, width: 4, height: 0.5, fontSize: 16, color: '#111111' }], PHOTO_SLIDE],
      { renderPagePixels: renderer.renderPagePixels, reportSkipped },
    );

    expect(renderer.requests).toHaveLength(1);
    const [request] = renderer.requests;
    expect(request.slideNumber).toBe(1);
    expect(request.profile.format).toBe('rgba');
    expect(request.source.renderModel.slides).toHaveLength(1);
    expect(request.source.renderModel.slides[0].index).toBe(1);
    expect(request.source.renderModel.slides[0].elements.map((node) => node.kind)).toEqual(['image']);
    expect(reportSkipped).not.toHaveBeenCalled();

    const contrast = findingsOf(result.feedback.findings, 'text_contrast_low');
    expect(contrast).toHaveLength(1);
    const [finding] = contrast;
    expect(finding.slides).toEqual([2]);
    expect(finding.evidence).toMatchObject({
      kind: 'color_contrast',
      textNode: { label: '亮处的白字' },
      containerNode: { kind: 'image' },
      containerInference: 'rendered_backdrop',
      backgroundColor: '#ECECEC',
    });
    if (finding.evidence.kind !== 'color_contrast') throw new Error('expected contrast evidence');
    expect(finding.evidence.belowThresholdSampleCount).toBe(finding.evidence.sampleCount);

    // Agent 读到的观察文本标明这条是按渲染底图判断的。
    const observation = buildInspectionObservation({
      presentationId: 'deck',
      versionId: result.versionId,
      totalSlideCount: result.totalSlideCount,
      shownSlideNumbers: result.requestedSlideNumbers,
      truncated: result.truncated,
      feedback: result.feedback,
    });
    expect(observation).toContain('backdrop=rendered');
  });

  it('暗照片上的白字不报', async () => {
    const renderer = fakeRenderer({ light: [40, 40, 40], dark: [20, 20, 20] });
    const result = await inspectWithBackdrops([PHOTO_SLIDE], { renderPagePixels: renderer.renderPagePixels, reportSkipped: noSkips() });
    expect(renderer.requests).toHaveLength(1);
    expect(findingsOf(result.feedback.findings, 'text_contrast_low')).toEqual([]);
  });

  it('每段字各垫一张磨砂卡时一页只画一张；盖住下层文字的卡片才另画', async () => {
    const frostedCard = (x: number, y: number): SlideChild => (
      { _type: 'Shape', position: 'absolute', x, y, width: 3, height: 0.9, fill: { color: '#FFFFFF', transparency: 70 } }
    );
    const caption = (content: string, x: number, y: number): SlideChild => (
      { _type: 'Text', content, position: 'absolute', x: x + 0.2, y: y + 0.2, width: 2.6, height: 0.5, fontSize: 14, color: '#FFFFFF' }
    );
    const sideBySide = fakeRenderer(BRIGHT_LEFT_PHOTO);
    await inspectWithBackdrops([[
      PHOTO,
      frostedCard(0.5, 0.5), caption('左边卡片', 0.5, 0.5),
      frostedCard(6, 0.5), caption('右边卡片', 6, 0.5),
    ]], { renderPagePixels: sideBySide.renderPagePixels, reportSkipped: noSkips() });
    // 右边那张卡在左边文字之上，但碰不到它，画进同一张图不影响左边文字的底。
    expect(sideBySide.requests).toHaveLength(1);
    expect(sideBySide.requests[0].source.renderModel.slides[0].elements.map((node) => node.kind)).toEqual(['image', 'shape', 'shape']);

    const stacked = fakeRenderer(BRIGHT_LEFT_PHOTO);
    await inspectWithBackdrops([[
      PHOTO,
      frostedCard(0.5, 0.5), caption('下层卡片', 0.5, 0.5),
      // 第二张卡盖住第一段文字：它画进图里会改掉第一段文字的底，必须分开画。
      frostedCard(1, 0.6), caption('上层卡片', 1, 0.6),
    ]], { renderPagePixels: stacked.renderPagePixels, reportSkipped: noSkips() });
    expect(stacked.requests.map((request) => request.source.renderModel.slides[0].elements.length)).toEqual([3, 2]);
  });

  it('只压在纯色形状上的页面不画底图', async () => {
    const renderer = fakeRenderer(BRIGHT_LEFT_PHOTO);
    await inspectWithBackdrops([[
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 1, y: 1, width: 4, height: 1, fill: '#1F4F8A' },
      { _type: 'Text', content: '深蓝卡片上的白字', position: 'absolute', x: 1.2, y: 1.2, width: 3.5, height: 0.5, fontSize: 14, color: '#FFFFFF' },
    ]], { renderPagePixels: renderer.renderPagePixels, reportSkipped: noSkips() });
    expect(renderer.renderPagePixels).not.toHaveBeenCalled();
  });

  it('照片读不到时跳过这一页并记下原因，其余页照常判断', async () => {
    const renderer = fakeRenderer(BRIGHT_LEFT_PHOTO);
    const reportSkipped = noSkips();
    const renderPagePixels = vi.fn(async (request: PresentationPagePixelsRequest) => {
      if (renderPagePixels.mock.calls.length === 1) {
        throw new SlidesPageRasterizationError('slides.page-raster.resource_load_failed', 'image missing', 1);
      }
      return renderer.renderPagePixels(request);
    });
    const result = await inspectWithBackdrops([PHOTO_SLIDE, PHOTO_SLIDE], { renderPagePixels, reportSkipped });

    expect(renderPagePixels).toHaveBeenCalledTimes(2);
    expect(reportSkipped).toHaveBeenCalledExactlyOnceWith({ slideNumber: 1, textCount: 2, reason: 'resource_load_failed' });
    expect(findingsOf(result.feedback.findings, 'text_contrast_low').map((finding) => finding.slides)).toEqual([[2]]);
  });

  it('宿主没有渲染进程时只试一次，记下没判的文字总数，inspect 照常返回', async () => {
    const reportSkipped = noSkips();
    const renderPagePixels = vi.fn(async (): Promise<never> => {
      throw Object.assign(new Error('no hidden worker host'), { code: 'hidden_worker_unavailable' });
    });
    const result = await inspectWithBackdrops([PHOTO_SLIDE, PHOTO_SLIDE], { renderPagePixels, reportSkipped });

    expect(renderPagePixels).toHaveBeenCalledOnce();
    expect(reportSkipped).toHaveBeenCalledExactlyOnceWith({ slideNumber: 1, textCount: 4, reason: 'hidden_worker_unavailable' });
    expect(findingsOf(result.feedback.findings, 'text_contrast_low')).toEqual([]);
  });

  it('其他渲染故障照常报错，不当成“没底图”掩盖过去', async () => {
    const renderPagePixels = vi.fn(async (): Promise<never> => {
      throw new SlidesPageRasterizationError('slides.page-raster.render_failed', 'worker crashed', 1);
    });
    await expect(inspectWithBackdrops([PHOTO_SLIDE], { renderPagePixels, reportSkipped: noSkips() }))
      .rejects.toThrow('worker crashed');
  });
});

describe('文字越出垫在下面的卡片或胶囊', () => {
  it('胶囊里的标签折成两行，上下都越出胶囊', async () => {
    const [finding] = findingsOf(await inspect([
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 0.5, y: 0.5, width: 0.9, height: 0.32, borderRadius: 0.16, fill: '#E6F4EF' },
      { _type: 'Text', content: '统一的基础工具组', role: 'label', position: 'absolute', x: 0.4, y: 0.5, width: 1.1, height: 0.32, verticalAlign: 'middle', fontSize: 11, color: '#1F6B57', textAlign: 'center' },
    ]), 'text_outside_container');
    expect(finding).toMatchObject({
      severity: 'warning',
      confidence: 'medium',
      evidence: { kind: 'container_overflow', overflowSides: ['top', 'bottom'], actualLineCount: 2, overflowLineCount: 2 },
    });
  });

  it('卡片正文最后一行掉到卡片外', async () => {
    const [finding] = findingsOf(await inspect([
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 2, y: 0.5, width: 2.4, height: 0.8, fill: '#F2F5F7' },
      { _type: 'Text', content: '所有文档都用同一组基础工具读写，插件只带来新的文档类型和命令，工具数量不会跟着文档类型一起增加。', position: 'absolute', x: 2.1, y: 0.6, width: 2.2, fontSize: 12, color: '#222222' },
    ]), 'text_outside_container');
    expect(finding?.evidence).toMatchObject({ kind: 'container_overflow', overflowSides: ['bottom'], actualLineCount: 4, overflowLineCount: 1 });
    if (finding?.evidence.kind !== 'container_overflow') throw new Error('expected container evidence');
    expect(finding.evidence.maxOverflowInches).toBeCloseTo(0.15, 2);
  });

  it('放得下的标签、横跨装饰圆的大标题、压在细线上的字和落在淡出影子上的页码都不报', async () => {
    const findings = await inspect([
      WHITE_PAGE,
      { _type: 'Shape', position: 'absolute', x: 0.5, y: 0.5, width: 1.4, height: 0.32, borderRadius: 0.16, fill: '#E6F4EF' },
      { _type: 'Text', content: '基础工具', role: 'label', position: 'absolute', x: 0.4, y: 0.5, width: 1.6, height: 0.32, verticalAlign: 'middle', fontSize: 11, color: '#1F6B57', textAlign: 'center' },
      // 大标题从装饰圆里起笔，横向远超圆：不是装在圆里的字。
      { _type: 'Shape', position: 'absolute', x: 0.4, y: 1.5, width: 1.2, height: 1.2, geometry: 'ellipse', fill: '#FDE68A' },
      { _type: 'Text', content: '文档类型一直加，工具不跟着加', position: 'absolute', x: 0.6, y: 1.8, width: 7, fontSize: 28, color: '#111111' },
      { _type: 'Shape', position: 'absolute', x: 0.5, y: 3.6, width: 6, height: 0.04, fill: '#CBD5E1' },
      { _type: 'Text', content: '时间线上的标注', position: 'absolute', x: 0.5, y: 3.45, width: 3, fontSize: 12, color: '#334155' },
      // 器物脚下的影子：径向渐变淡到透明，没有边，页码压在它边缘不算越出容器。
      {
        _type: 'Shape', position: 'absolute', x: 5.3, y: 4.83, width: 4.2, height: 0.42, geometry: 'ellipse',
        fill: { type: 'radial', stops: [{ color: '#000000', position: 0, opacity: 0.6 }, { color: '#000000', position: 1, opacity: 0 }] },
      },
      { _type: 'Text', content: '06', role: 'page-number', position: 'absolute', x: 9.1, y: 5.17, width: 0.4, fontSize: 10, color: '#94A3B8' },
    ]);
    expect(findingsOf(findings, 'text_outside_container')).toEqual([]);
  });
});
