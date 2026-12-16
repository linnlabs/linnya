import { describe, expect, it } from 'vitest';
import type { TextRenderNode } from '../../../../../types/render';
import { buildTextGroupConfig, buildTextLineConfigs } from '../textBuilder';

function makeTextNode(overrides: Partial<TextRenderNode> = {}): TextRenderNode {
  return {
    id: 'text-1',
    kind: 'text',
    box: { x: 1, y: 1, w: 3, h: 1, unit: 'in' },
    zIndex: 0,
    paragraphs: [{
      runs: [
        {
          text: 'Red',
          fontFamily: 'Missing Sans',
          resolvedFontFamily: 'Resolved Sans',
          fontSize: 12,
          color: '#FF0000',
        },
        {
          text: ' Bold',
          fontFamily: 'Missing Serif',
          resolvedFontFamily: 'Resolved Serif',
          fontSize: 14,
          fontWeight: 'bold',
          color: '#0000FF',
        },
      ],
    }],
    padding: { top: 0.1, left: 0.2, right: 0.1, bottom: 0.1 },
    wrap: 'word',
    ...overrides,
  };
}

describe('textBuilder', () => {
  it('renders backend layout slices without Konva wrapping', () => {
    const node = makeTextNode({
      layout: {
        lines: [{
          paragraphIndex: 0,
          y: 0.15,
          baseline: 0.13,
          height: 0.2,
          width: 1,
          align: 'left',
          slices: [
            { paragraphIndex: 0, runIndex: 0, text: 'Red', x: 0, width: 0.3, textY: 0.15 },
            { paragraphIndex: 0, runIndex: 1, text: ' Bold', x: 0.3, width: 0.5, textY: 0.15 },
          ],
        }],
        contentHeightInches: 0.2,
        appliedFontScale: 0.8,
        appliedLineSpacingReduction: 0,
        advanceSource: 'heuristic',
        overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
      },
    });

    const configs = buildTextLineConfigs(node);

    expect(configs).toHaveLength(2);
    expect(configs[0]).toEqual(expect.objectContaining({
      text: 'Red',
      wrap: 'none',
      x: 0.2 * 96,
      y: (0.1 + 0.15) * 96,
      fontFamily: 'Resolved Sans',
      fill: '#FF0000',
      fontSize: 12 * 0.8 * (96 / 72),
    }));
    expect(configs[1]).toEqual(expect.objectContaining({
      text: ' Bold',
      wrap: 'none',
      x: (0.2 + 0.3) * 96,
      fontFamily: 'Resolved Serif',
      fontStyle: 'bold',
      fill: '#0000FF',
      fontSize: 14 * 0.8 * (96 / 72),
    }));
    expect(configs[0]?.width).toBeUndefined();
    expect(configs[0]?.align).toBe('left');
  });

  it('only delegates justify spacing to Konva after backend layout', () => {
    const node = makeTextNode({
      layout: {
        lines: [{
          paragraphIndex: 0,
          y: 0,
          baseline: 0.13,
          height: 0.2,
          width: 1,
          align: 'justify',
          slices: [
            { paragraphIndex: 0, runIndex: 0, text: 'Red', x: 0, width: 0.3, textY: 0 },
          ],
        }],
        contentHeightInches: 0.2,
        appliedFontScale: 1,
        appliedLineSpacingReduction: 0,
        advanceSource: 'heuristic',
        overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
      },
    });

    expect(buildTextLineConfigs(node)[0]).toMatchObject({
      align: 'justify',
      width: 0.3 * 96 + 1,
    });
  });

  it('paints the resolved face style when it differs from the author request', () => {
    const node = makeTextNode({
      paragraphs: [{
        runs: [{
          text: '正文',
          fontFamily: 'Missing CJK',
          resolvedFontFamily: 'Resolved CJK',
          fontWeight: 'normal',
          resolvedFontWeight: 'bold',
          resolvedFontStyle: 'normal',
          fontSize: 18,
        }],
      }],
      layout: {
        lines: [{
          paragraphIndex: 0,
          y: 0,
          baseline: 0.2,
          height: 0.25,
          width: 0.5,
          align: 'left',
          slices: [{ paragraphIndex: 0, runIndex: 0, text: '正文', x: 0, width: 0.5, textY: 0 }],
        }],
        contentHeightInches: 0.25,
        appliedFontScale: 1,
        appliedLineSpacingReduction: 0,
        advanceSource: 'harfbuzz',
        overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
      },
    });

    expect(buildTextLineConfigs(node)[0]).toMatchObject({
      fontFamily: 'Resolved CJK',
      fontStyle: 'bold',
    });

    // 普通字面仍需保留作者的强调，交给浏览器合成；不能把“没有斜体文件”解释成取消斜体。
    const run = node.paragraphs[0]!.runs[0]!;
    if (!('text' in run)) throw new Error('Expected text run');
    run.resolvedFontWeight = 'normal';
    run.fontWeight = 'bold';
    run.fontStyle = 'italic';
    expect(buildTextLineConfigs(node)[0]?.fontStyle).toBe('italic bold');
    run.fontWeight = 'normal';
    expect(buildTextLineConfigs(node)[0]?.fontStyle).toBe('italic');
    run.fontStyle = 'normal';
    expect(buildTextLineConfigs(node)[0]?.fontStyle).toBe('normal');
  });

  it('does not use backend advance as a Konva paint clipping boundary', () => {
    const node = makeTextNode({
      box: { x: 0.7, y: 1.23, w: 2.15, h: 0.22, unit: 'in' },
      paragraphs: [{
        runs: [{
          text: 'DESIGNED TENSION',
          fontFamily: 'Avenir Next',
          resolvedFontFamily: 'Avenir Next',
          fontSize: 6.8,
          fontWeight: 'bold',
          letterSpacing: 1.55,
        }],
      }],
      layout: {
        lines: [{
          paragraphIndex: 0,
          y: 0,
          baseline: 0.075556,
          height: 0.094444,
          width: 1.231472,
          align: 'left',
          slices: [{
            paragraphIndex: 0,
            runIndex: 0,
            text: 'DESIGNED TENSION',
            x: 0,
            width: 1.231468,
            textY: 0,
          }],
        }],
        contentHeightInches: 0.094444,
        appliedFontScale: 1,
        appliedLineSpacingReduction: 0,
        advanceSource: 'heuristic',
        overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
      },
    });

    expect(buildTextLineConfigs(node)[0]).toMatchObject({
      text: 'DESIGNED TENSION',
      align: 'left',
      wrap: 'none',
    });
    expect(buildTextLineConfigs(node)[0]).not.toHaveProperty('width');
    expect(buildTextGroupConfig(node)).toMatchObject({
      clipWidth: 2.15 * 96,
    });
  });

  it('draws vertical glyph runs on the column axis instead of logical slice coordinates', () => {
    const node = makeTextNode({
      box: { x: 0, y: 0, w: 2, h: 3, unit: 'in' },
      padding: { top: 0, left: 0, right: 0, bottom: 0 },
      writingMode: 'vertical-rl',
      paragraphs: [{ runs: [{ text: '茶A，', fontSize: 72, color: '#000000' }] }],
      layout: {
        writingMode: 'vertical-rl',
        lines: [{
          paragraphIndex: 0,
          y: 0,
          baseline: 0.8,
          height: 1,
          width: 2.5,
          align: 'left',
          slices: [{
            paragraphIndex: 0,
            runIndex: 0,
            text: '茶A，',
            x: 0.25,
            width: 2.5,
            textY: 0,
            verticalGlyphRuns: [
              { text: '茶', offset: 0, orientation: 'upright' },
              { text: 'A', offset: 1, orientation: 'rotated' },
              { text: '，', offset: 1.5, orientation: 'corner' },
            ],
          }],
        }],
        contentHeightInches: 1,
        appliedFontScale: 1,
        appliedLineSpacingReduction: 0,
        advanceSource: 'harfbuzz',
        overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
      },
    });
    const [upright, rotated, corner] = buildTextLineConfigs(node);
    // 第一列贴右：列 [1in, 2in]，中轴 1.5in = 144px，字号 96px。
    expect(upright).toMatchObject({ text: '茶', x: 96, y: 24 });
    expect(upright).not.toHaveProperty('rotation');
    expect(rotated).toMatchObject({ text: 'A', x: 192, y: 120, rotation: 90 });
    expect(corner!.x).toBeCloseTo(96 + 57.6);
    expect(corner!.y).toBeCloseTo(168 - 57.6);
  });

  it('requires shared backend layout instead of running a renderer wrap fallback', () => {
    expect(() => buildTextLineConfigs(makeTextNode()))
      .toThrow('missing shared text layout');
  });

  it('clips clip/ellipsis nodes to the outer text box so glyphs may enter padding', () => {
    const clipConfig = buildTextGroupConfig(makeTextNode({ overflow: 'clip' }));
    if (!('clipWidth' in clipConfig)) throw new Error('Expected clipped text config');
    expect(clipConfig.clipX).toBe(0);
    expect(clipConfig.clipY).toBe(0);
    expect(clipConfig.clipWidth).toBeCloseTo(3 * 96);
    expect(clipConfig.clipHeight).toBeCloseTo(1 * 96);

    const narrowAxisLabel = buildTextGroupConfig(makeTextNode({
      box: { x: 5.18, y: 2.98, w: 0.18, h: 0.84, unit: 'in' },
      padding: { top: 0.05, right: 0.1, bottom: 0.05, left: 0.1 },
      overflow: 'clip',
    }));
    if (!('clipWidth' in narrowAxisLabel)) throw new Error('Expected clipped label config');
    expect(narrowAxisLabel.clipWidth).toBeCloseTo(0.18 * 96);
    expect(buildTextGroupConfig(makeTextNode({ overflow: 'visible' })))
      .not.toHaveProperty('clipWidth');
  });
});

describe('textBuilder 文字效果', () => {
  const layout: TextRenderNode['layout'] = {
    lines: [{
      paragraphIndex: 0, y: 0.15, baseline: 0.13, height: 0.2, width: 1, align: 'left',
      slices: [
        { paragraphIndex: 0, runIndex: 0, text: 'Red', x: 0, width: 0.3, textY: 0.15 },
        { paragraphIndex: 0, runIndex: 1, text: ' Bold', x: 0.3, width: 0.5, textY: 0.15 },
      ],
    }],
    contentHeightInches: 0.2,
    appliedFontScale: 1,
    appliedLineSpacingReduction: 0,
    advanceSource: 'heuristic',
    overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
  };

  it('渐变按整行文字的外框铺（同 PowerPoint）：同一行的两段连成一条，不铺到文本框空白处', () => {
    const node = makeTextNode({
      layout,
      textEffects: { fill: { type: 'linear', angle: 0, stops: [{ position: 0, color: '#000000' }, { position: 1, color: '#FFFFFF' }] } },
    });
    const [first, second] = buildTextLineConfigs(node);
    expect(first.fill).toBeUndefined();
    // 行宽 0.8 英寸：第一段从 0 开始，第二段的起点在它左边 0.3 英寸，终点同为行尾。
    expect(first.fillLinearGradientStartPoint?.x).toBeCloseTo(0);
    expect(first.fillLinearGradientEndPoint?.x).toBeCloseTo(0.8 * 96);
    expect(second.fillLinearGradientStartPoint?.x).toBeCloseTo(-0.3 * 96);
    expect(second.fillLinearGradientEndPoint?.x).toBeCloseTo(0.5 * 96);
    expect(buildTextGroupConfig(node)).toHaveProperty('clipWidth');
  });

  it('空心字关掉填充，描边按 pt 换算并乘透明度；投影和描边时文本框不裁剪', () => {
    const node = makeTextNode({
      layout,
      textEffects: {
        fill: { type: 'none' },
        stroke: { color: '#1F3A5F', width: 1.5 },
        shadow: { color: '#000000', blur: 4, offsetX: 0, offsetY: 3 },
        opacity: 0.5,
      },
    });
    const [first] = buildTextLineConfigs(node);
    expect(first).toMatchObject({
      fillEnabled: false,
      strokeWidth: 1.5 * (96 / 72),
      shadowEnabled: true,
      shadowOpacity: 0.3,
      shadowOffsetY: 3 * (96 / 72),
    });
    expect(first.stroke).toMatch(/^rgba\(31, ?58, ?95, ?0\.5\)$/);
    expect(buildTextGroupConfig(node)).not.toHaveProperty('clipWidth');
  });

  it('只写透明度时把原纯色转成半透明', () => {
    const [first] = buildTextLineConfigs(makeTextNode({ layout, textEffects: { opacity: 0.25 } }));
    expect(first.fill).toMatch(/^rgba\(255, ?0, ?0, ?0\.25\)$/);
  });
});
