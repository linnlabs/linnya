import { beforeAll, describe, expect, it } from 'vitest';
import type { LayoutSlideNode } from '@plugin/slides/shared';

import { compileFlexInput } from '../codegen/compose/flex-layout/FlexLayoutCompiler';
import { initYoga } from '../codegen/compose/flex-layout/YogaAdapter';
import { buildDeckSpecFromDirectInput } from '../codegen/compose/presentationComposeInput';
import { RenderModelMapper } from '../engine/parser/RenderModelMapper';
import { AestheticLint } from '../engine/quality/AestheticLint';
import { renderModelToLintInfo } from '../engine/quality/renderModelToLintInfo';

const PHOTO = '/abs/desert.jpg';
const THUMB = '/abs/detail.jpg';

/**
 * 复刻稿里常见的分层手法：照片铺底 + 渐隐压暗层、巨型装饰序号贴边出血、卡片上的缩略图。
 * 这些是有意的叠放，自检不应要求改掉；同一页里真正撞到一起的正文仍要报告。
 */
function techniqueSlide(): LayoutSlideNode {
  return {
    _type: 'Slide',
    children: [
      { _type: 'Image', src: PHOTO, position: 'absolute', x: 0, y: 0, width: 10, height: 3.2, fitMode: 'cover' },
      {
        _type: 'Shape', position: 'absolute', x: 0, y: 0, width: 6.4, height: 3.2,
        fill: {
          type: 'linear', angle: 0,
          stops: [
            { color: '#16302B', position: 0, opacity: 0.85 },
            { color: '#16302B', position: 1, opacity: 0 },
          ],
        },
      },
      {
        _type: 'Text', content: '选址与布局', position: 'absolute',
        x: 0.5, y: 0.3, width: 5, height: 0.6, fontSize: 28, color: '#FFFFFF',
      },
      {
        _type: 'Text', content: '荒漠日照充足、地势平整', position: 'absolute',
        x: 0.5, y: 1.0, width: 5, height: 0.4, fontSize: 18, color: '#FFFFFF',
      },
      {
        _type: 'Text', content: '01', role: 'decoration', bleed: 0.4,
        position: 'absolute', x: 7.2, y: 1.9, width: 2.6, height: 1.9,
        fontSize: 120, fontWeight: 'bold', color: '#FFFFFF',
      },
      {
        _type: 'Shape', position: 'absolute', x: 0.5, y: 3.5, width: 3, height: 1.8,
        fill: '#F4EBDD',
      },
      { _type: 'Image', src: THUMB, position: 'absolute', x: 0.7, y: 3.7, width: 1.2, height: 0.9, fitMode: 'cover' },
      {
        _type: 'Text', content: '器身细部', role: 'caption', position: 'absolute',
        x: 2.0, y: 3.7, width: 1.4, height: 0.3, fontSize: 10, color: '#555555',
      },
      {
        _type: 'Text', content: '正文压在图上', position: 'absolute',
        x: 0.8, y: 3.95, width: 1.0, height: 0.4, fontSize: 14, color: '#222222',
      },
      {
        _type: 'Text', content: '02', position: 'absolute',
        x: 7.2, y: 4.2, width: 2.6, height: 1.9, fontSize: 28, color: '#333333',
      },
    ],
  };
}

async function lintTechniqueSlide() {
  const compiled = compileFlexInput({ title: 'Layering techniques', slides: [techniqueSlide()] });
  if (!compiled.input) throw new Error(compiled.error);
  const deckSpec = buildDeckSpecFromDirectInput(compiled.input);
  const model = new RenderModelMapper().fromGeneratedDeck('deck', 1, deckSpec.title, deckSpec, { width: 10, height: 5.625 });
  const report = new AestheticLint().lint(renderModelToLintInfo(model));
  return [...report.layout.issues, ...report.aesthetic];
}

function overlapLabels(issues: Awaited<ReturnType<typeof lintTechniqueSlide>>): string[] {
  return issues.flatMap((issue) => (
    issue.code === 'element_overlap' && issue.evidence.kind === 'node_overlap'
      ? [issue.evidence.nodes.map((node) => node.kind).sort().join('+')]
      : []
  ));
}

describe('有意的分层手法不被自检误伤', () => {
  beforeAll(async () => {
    await initYoga();
  });

  it('压暗层、装饰序号出血和卡片缩略图不报，真正压住内容的正文和未声明的越界照报', async () => {
    const issues = await lintTechniqueSlide();

    // 只剩正文压住缩略图这一处重叠；压暗层×照片、装饰字×照片、卡片×缩略图都不报。
    expect(overlapLabels(issues)).toEqual(['image+text']);

    const outOfBounds = issues.filter((issue) => issue.code === 'out_of_bounds');
    expect(outOfBounds).toHaveLength(1);
    const overflowing = outOfBounds[0]?.evidence;
    expect(overflowing?.kind === 'node_bounds' && overflowing.node.label).toBe('02');

    // 装饰序号不算正文层级：28 / 18 / 14 / 10pt 正好四档，算上 120pt 的装饰字就会超限。
    expect(issues.some((issue) => issue.code === 'font_size_tier_overload')).toBe(false);
  });
});
