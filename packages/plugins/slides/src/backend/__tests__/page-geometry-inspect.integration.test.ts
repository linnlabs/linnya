import { expect, it } from 'vitest';
import type { RenderNode } from '@plugin/slides/shared';
import { collectRenderNodeSelectionGeometries } from '../../renderer/features/renderNodeSelection';
import { LayoutLint } from '../engine/quality/LayoutLint';
import { renderModelToLintInfo } from '../engine/quality/renderModelToLintInfo';
import { inspectDeckSource } from './helpers/inspect-deck-source';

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
