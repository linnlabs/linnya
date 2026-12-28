import { expect, it } from 'vitest';
import type { RenderNode } from '@plugin/slides/shared';
import { collectRenderNodeSelectionGeometries } from '../../renderer/features/renderNodeSelection';
import { LayoutLint } from '../engine/quality/LayoutLint';
import { renderModelToLintInfo } from '../engine/quality/renderModelToLintInfo';
import { inspectDeckSource } from './helpers/inspect-deck-source';
import { isSlideRenderModel } from '@plugin/slides/shared/renderModel';
import { resolveFormulaPlacement } from '../../renderer/features/formulaRendering';
import { buildInspectionObservation, type DiagnosticToolFeedbackPayload } from '../features/presentationInspection';
import { buildSlidesCliInspectionReport } from '../features/presentationCli/functions/buildSlidesCliInspectionReport';

function rectanglePage(left: number, height: number, rotate: number, bleed?: number, geometry = 'rect') {
  return `
const s = createSlide();
s.add(createShape(${JSON.stringify({ position: 'absolute', left, top: 1, width: 2, height, rotate, bleed, geometry, fill: '#2468C4' })}));
compose({title: '投影', slides: [s]});`;
}

it('检查按旋转后的轮廓区分越界、合法出血、贴边与页内，圆和菱形不占选区四角', async () => {
  for (const [left, height, angle, bleed, geometry, expected] of [
    [0.2, 2, 0, undefined, 'rect', undefined],
    [0.2, 2, 45, undefined, 'rect', 'out_of_bounds'],
    [0.2, 2, -45, 0.22, 'rect', undefined],
    [0.2, 2, 45, 0.2, 'rect', 'out_of_bounds'],
    [0.5, 2, 45, undefined, 'rect', 'element_edge_margin'],
    [-0.2, 0.4, 90, undefined, 'rect', undefined],
    [0.2, 2, 45, undefined, 'ellipse', undefined],
    [0.2, 2, 45, undefined, 'diamond', undefined],
  ] as const) {
    const source = rectanglePage(left, height, angle, bleed, geometry);
    const { findings, model } = await inspectDeckSource('page-bounds', source);
    const edges = findings.filter(f => f.code === 'out_of_bounds' || f.code === 'element_edge_margin');
    expect(edges.map(f => f.code), source).toEqual(expected ? [expected] : []);
    if (!expected) continue;
    const [selection] = collectRenderNodeSelectionGeometries(model.slides[0].elements,
      (node): node is Extract<RenderNode, { kind: 'shape' }> => node.kind === 'shape');
    const evidence = edges[0].evidence;
    if (evidence.kind !== 'node_bounds') throw new Error('Expected edge evidence');
    expect(evidence.violatedSides).toEqual(['left']);
    expect(evidence.margins.left).toBeCloseTo(left + 1 - Math.SQRT2);
    expect(evidence.margins.left).toBeCloseTo(selection.bounds.x);
    expect(evidence.node.finalBox).toEqual(model.slides[0].elements[0].box);
    expect(model.slides[0].elements[0].box.x).toBeCloseTo(left);
  }
});

it('组内矩形在父组旋转后越过页顶，检查和选区都用页面坐标', async () => {
  const { model } = await inspectDeckSource('group-bounds', rectanglePage(-0.3, 0.4, 0));
  const slide = model.slides[0];
  slide.elements = [{
    id: 'panel', kind: 'group', box: { x: 1, y: 0.1, w: 3, h: 3, unit: 'in' },
    rotation: 90, zIndex: 0, children: slide.elements,
  }];
  const [selection] = collectRenderNodeSelectionGeometries(slide.elements,
    (node): node is Extract<RenderNode, { kind: 'shape' }> => node.kind === 'shape');
  expect(selection.bounds.y).toBeCloseTo(-0.2);
  const report = new LayoutLint().lint(renderModelToLintInfo(model));
  const edges = report.issues.filter(f => f.code === 'out_of_bounds');
  expect(edges).toHaveLength(1);
  expect(edges[0].evidence).toMatchObject({ violatedSides: ['top'], margins: { top: expect.closeTo(-0.2) } });
});

it('独立公式按实际缩放检查字号，加表不改变判断，零高度只报未分配空间', async () => {
  const { model, findings } = await inspectDeckSource('fit-formula', String.raw`
const a = createSlide();
const b = createSlide();
const c = createSlide();
const d = createSlide();
const e = createSlide();
function addFormula(slide, width, height) {
  slide.add(createFormula({
    latex: "\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}",
    fontSize: 34, color: "#2468C4", width, height, altText: "一元二次方程求根公式",
    position: "absolute", left: 0.5, top: 0.5,
  }));
}
addFormula(a, 8.8, 1.45);
addFormula(b, 8.8, 0.1);
addFormula(c, 0.2, 1.45);
addFormula(d, 8.8, 0);
addFormula(e, 8.8, 0.1);
e.add(createTable({width: 3, height: 1, position: "absolute", left: 1, top: 2, rows: [["1","2"]]}));
compose({title: "公式", slides: [a,b,c,d,e]});`);
  const small = findings.filter(f => f.code === 'font_size_below_floor');
  expect(small.map(f => f.slides)).toEqual([[2], [3], [5]]);
  const zero = findings.filter(f => f.code === 'zero_sized_renderable');
  expect(zero.map(f => f.slides)).toEqual([[4]]);
  const normal = model.slides[0].elements.find(el => el.kind === 'formula');
  if (!normal) throw new Error('Missing reference formula');
  const naturalHeight = resolveFormulaPlacement(normal).height;
  expect(naturalHeight).toBeLessThan(normal.box.h * 96);
  for (const slide of model.slides) {
    expect(isSlideRenderModel(slide)).toBe(true);
    const formula = slide.elements.find(el => el.kind === 'formula');
    if (!formula) throw new Error('Missing formula');
    const image = resolveFormulaPlacement(formula);
    if (slide.index === 0) continue;
    if (slide.index === 3) {
      expect(image.height).toBe(0);
      continue;
    }
    const finding = small.find(f => f.slides[0] === slide.index + 1);
    if (!finding) throw new Error('Missing formula finding');
    expect(finding.confidence).toBe('high');
    expect(finding.evidence.node?.nodeId).toBe(formula.id);
    // 用整框尺寸和同一公式的正常渲染高度独立换算，不读取检查端计算的比例。
    expect(finding.evidence.actual).toBeCloseTo(34 * image.height / naturalHeight, 2);
    if (slide.index === 2) expect(image.width).toBeCloseTo(19.2);
    else expect(image.height).toBeCloseTo(9.6);
  }
  const pages = model.slides.map(slide => slide.index + 1);
  const feedback: DiagnosticToolFeedbackPayload = {
    artifact: { presentationId: model.presentationId, versionId: 'rev', slideCount: pages.length },
    pageSummaries: [], sceneGraph: [], spatialAnalysis: [], buildStatus: { state: 'ready' }, findings,
  };
  const result = { versionId: 'rev', totalSlideCount: pages.length, truncated: false, feedback };
  const cli = buildSlidesCliInspectionReport({ ...result, renderModel: model, requestedSlideNumbers: pages });
  const observation = buildInspectionObservation({ ...result, presentationId: model.presentationId, shownSlideNumbers: pages });
  const warning = cli.findings.find(finding => finding.code === 'font_size_below_floor');
  if (!warning) throw new Error('Missing CLI formula warning');
  expect(warning.action).toContain('公式框');
  expect(observation).toContain(warning.action);
});
