import { describe, expect, it } from 'vitest';

import {
  analyzeStyleScaleDeclaration,
  analyzeStyleScaleSource,
  compareStyleScale,
  formatStyleScaleBaseline,
  parseStyleScaleBaseline,
  runStyleScaleRatchet,
} from '../guards/renderer-style-scale-ratchet';

describe('Renderer style scale ratchet', () => {
  // 需要遍历全部 Renderer CSS，完整测试并行时不应受 5 秒默认值限制。
  it('当前刻度债务与 baseline 精确一致', () => {
    expect(runStyleScaleRatchet()).toEqual({ expanded: [], reduced: [] });
  }, 30_000);

  it('token 引用不计数，写死值按规则计数', () => {
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('font-size', 'var(--font-size-body)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('font-size', '13px'))).toEqual({ 'SCALE-01-font-size': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('padding', 'var(--space-1-5) var(--space-3)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('padding', '6px 12px 1px'))).toEqual({ 'SCALE-05-spacing': 2 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('margin', 'var(--spacing-sm)'))).toEqual({
      'SCALE-09-legacy-alias': 1,
    });
  });

  it('只统计跨组件层级与非零动效，保留几何与单行对齐的合理写法', () => {
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('z-index', '2'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('z-index', '1000'))).toEqual({ 'SCALE-06-z-index': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('border-radius', '50%'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('line-height', '1'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'opacity 0s linear'))).toEqual({});
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'opacity var(--duration-short) var(--ease-enter)')),
    ).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'opacity 0.2s ease, color 150ms ease-out'))).toEqual({
      'SCALE-07-duration': 2,
      'SCALE-08-easing': 2,
    });
  });

  it('基础色阶在属性与自定义属性中都计数，语义 token 与黑白遮罩不计数', () => {
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', 'var(--color-red-400)'))).toEqual({
      'COLOR-01-base-palette': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('--local-bg', 'var(--color-gray-850)'))).toEqual({
      'COLOR-01-base-palette': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', 'var(--color-error-text)'))).toEqual({});
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('background', 'color-mix(in srgb, var(--color-black) 50%, transparent)')),
    ).toEqual({});
  });

  it('写死的颜色字面量计数，纯黑纯白遮罩、语义 token 与 SVG 片段引用不计', () => {
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', '#6b7280'))).toEqual({ 'COLOR-02-raw-color-literal': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('--x', '#abc'))).toEqual({ 'COLOR-02-raw-color-literal': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('box-shadow', '0 0 0 1px rgba(231, 76, 60, 0.35)'))).toEqual({
      'COLOR-02-raw-color-literal': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('background', 'hsl(210 40% 96%)'))).toEqual({
      'COLOR-02-raw-color-literal': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('box-shadow', '0 4px 16px rgba(0, 0, 0, 0.24)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('background', 'rgba(255,255,255,.5)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', '#fff'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', '#000000'))).toEqual({});
    for (const color of ['#0008', '#fff8', '#00000080', 'rgb(0 0 0 / 50%)', 'rgb(255 255 255 / .5)', 'rgb(100% 100% 100% / .5)']) {
      expect(Object.fromEntries(analyzeStyleScaleDeclaration('background', color)), color).toEqual({});
    }
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('background', 'rgb(0 12 0 / 50%)'))).toEqual({
      'COLOR-02-raw-color-literal': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('fill', 'url(#gradient-a)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', 'color-mix(in srgb, var(--color-error) 35%, transparent)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('color', 'var(--color-text-primary)'))).toEqual({});
  });

  it('transition 列表里的 all 计数，具体属性与 all 前缀的属性名不计数', () => {
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'all var(--duration-short) var(--ease-standard)')),
    ).toEqual({ 'MOTION-01-transition-all': 1 });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'opacity var(--duration-short), all var(--duration-long)')),
    ).toEqual({ 'MOTION-01-transition-all': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('transition-property', 'all'))).toEqual({
      'MOTION-01-transition-all': 1,
    });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'background-color var(--duration-short) var(--ease-standard)')),
    ).toEqual({});
  });

  it('MOTION-02 捕获布局属性与 backdrop-filter 过渡、布局 will-change 与无限主线程关键帧，放行合成器与 grid 0fr 方案', () => {
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'width var(--duration-short) var(--ease-standard), height var(--duration-short)')),
    ).toEqual({ 'MOTION-02-non-compositor-motion': 2 });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'margin-left 200ms cubic-bezier(0.4, 0, 0.2, 1), opacity 200ms ease')),
    ).toEqual({
      'MOTION-02-non-compositor-motion': 1,
      'SCALE-07-duration': 2,
      'SCALE-08-easing': 2,
    });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition-property', 'backdrop-filter, transform')),
    ).toEqual({ 'MOTION-02-non-compositor-motion': 1 });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('will-change', 'margin-left, width, transform')),
    ).toEqual({ 'MOTION-02-non-compositor-motion': 2 });
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('will-change', 'transform, opacity')),
    ).toEqual({});
    expect(
      Object.fromEntries(analyzeStyleScaleDeclaration('transition', 'grid-template-rows var(--duration-medium) var(--ease-standard), opacity var(--duration-medium)')),
    ).toEqual({});

    const badInfiniteSource = [
      '.loader { animation: shimmer-bg 1.6s linear infinite, ping-shadow 2s ease-out infinite; }',
      '@keyframes shimmer-bg { 0% { background-position: 100% 0; } 100% { background-position: -100% 0; } }',
      '@keyframes ping-shadow { 0% { box-shadow: 0 0 0 0 rgba(0,0,0,0.2); offset-distance: 0%; } 100% { box-shadow: 0 0 0 8px rgba(0,0,0,0); offset-distance: 100%; } }',
    ].join('\n');
    expect(Object.fromEntries(analyzeStyleScaleSource(badInfiniteSource))).toEqual({
      'MOTION-02-non-compositor-motion': 3,
    });

    const splitInfiniteSource = [
      '.beam { animation-name: slide-left; animation-iteration-count: infinite; animation-duration: 1.6s; }',
      '@keyframes slide-left { from { left: 0; } to { left: 100%; } }',
    ].join('\n');
    expect(Object.fromEntries(analyzeStyleScaleSource(splitInfiniteSource))).toEqual({
      'MOTION-02-non-compositor-motion': 1,
      'SCALE-07-duration': 1,
    });

    const compositorInfiniteSource = [
      '.spinner { animation: spin 1s linear infinite; }',
      '@keyframes spin { from { transform: rotate(0deg); opacity: 0.8; } to { transform: rotate(360deg); opacity: 1; } }',
      '.once { animation: expand var(--duration-medium) var(--ease-standard) 1; }',
      '@keyframes expand { from { width: 0; } to { width: 100%; } }',
    ].join('\n');
    expect(Object.fromEntries(analyzeStyleScaleSource(compositorInfiniteSource))).toEqual({});
  });

  it('自定义属性、选择器与注释不参与刻度统计', () => {
    const source = [
      '/* font-size: 99px */',
      '.a:hover { --local-gap: 12px; color: var(--color-text-primary); }',
      '@media (max-width: 600px) { .b { font-weight: 600 !important; } }',
    ].join('\n');
    expect(Object.fromEntries(analyzeStyleScaleSource(source))).toEqual({ 'SCALE-02-font-weight': 1 });
  });

  it('同一文件新增写死值形成扩张，减少则要求收紧 baseline', () => {
    const file = 'apps/renderer/example.css';
    const baseline = [{ ruleId: 'SCALE-05-spacing' as const, file, count: 2 }];
    expect(compareStyleScale([{ ruleId: 'SCALE-05-spacing', file, count: 3 }], baseline).expanded).toEqual([
      { ruleId: 'SCALE-05-spacing', file, count: 1 },
    ]);
    expect(compareStyleScale([{ ruleId: 'SCALE-05-spacing', file, count: 1 }], baseline).reduced).toEqual([
      { ruleId: 'SCALE-05-spacing', file, count: 1 },
    ]);
  });

  it('baseline 往返稳定并拒绝未知规则', () => {
    const entries = [{ ruleId: 'SCALE-01-font-size' as const, file: 'apps/renderer/a.css', count: 4 }];
    expect(parseStyleScaleBaseline(formatStyleScaleBaseline(entries))).toEqual(entries);
    expect(() => parseStyleScaleBaseline('1\tSCALE-99-unknown\tapps/renderer/a.css')).toThrow('无效 baseline rule');
  });

  it('有意取值不计入债务：相对字号、循环动画、版面尺寸、居中行高与 scale-exempt 标注', () => {
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('font-size', '0.85em'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('font-size', '0.75rem'))).toEqual({ 'SCALE-01-font-size': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('animation', 'spin 1s linear infinite'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('animation', 'fade-in 0.4s ease-out'))).toEqual({
      'SCALE-07-duration': 1,
      'SCALE-08-easing': 1,
    });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('padding', '56px var(--space-4)'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('padding', '36px'))).toEqual({ 'SCALE-05-spacing': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('margin', '1.4em 0 0.4em'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('margin', '2rem'))).toEqual({ 'SCALE-05-spacing': 1 });
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('line-height', '28px'))).toEqual({});
    expect(Object.fromEntries(analyzeStyleScaleDeclaration('line-height', '1.4'))).toEqual({ 'SCALE-03-line-height': 1 });
    const source = '.a { font-size: 20px; /* scale-exempt: 图标字形尺寸 */ padding: 7px; }';
    expect(Object.fromEntries(analyzeStyleScaleSource(source))).toEqual({ 'SCALE-05-spacing': 1 });
  });
});
