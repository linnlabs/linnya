import { describe, expect, it } from 'vitest';
import { resolveElementPropertyToolbarPosition } from './elementPropertyToolbarGeometry';

const viewport = { width: 600, height: 400 };
const surface = { width: 180, height: 36 };

describe('选区属性工具条的可见边界', () => {
  it('选择优先在上方；顶边选择翻到下方', () => {
    const selection = { left: 120, top: 100, width: 200, height: 80 };
    const plain = resolveElementPropertyToolbarPosition({ selection, viewport }, surface);
    expect(plain).not.toBeNull();
    expect((plain?.top ?? 0) + surface.height).toBeLessThan(selection.top);
    const topSelection = { ...selection, top: 0 };
    expect(resolveElementPropertyToolbarPosition({ selection: topSelection, viewport }, surface)?.top).toBeGreaterThan(topSelection.height);
  });

  it('上方落进顶部命令条区域时翻到选区下方', () => {
    const selection = { left: 120, top: 90, width: 200, height: 80 };
    expect((resolveElementPropertyToolbarPosition({ selection, viewport }, surface)?.top ?? 0)).toBeLessThan(selection.top);
    expect(resolveElementPropertyToolbarPosition({ selection, viewport, reservedTop: 56 }, surface)?.top)
      .toBeGreaterThan(selection.top + selection.height);
  });

  it('超大父框和越界子元素的并集保持工具条可触达；完全离开视口才隐藏', () => {
    for (const selection of [
      { left: -200, top: -100, width: 1000, height: 600 },
      { left: 550, top: 160, width: 200, height: 100 },
      { left: -100, top: 360, width: 200, height: 100 },
    ]) {
      const position = resolveElementPropertyToolbarPosition({ selection, viewport }, surface);
      expect(position).not.toBeNull();
      expect(position?.left).toBeGreaterThanOrEqual(0);
      expect((position?.left ?? 0) + surface.width).toBeLessThanOrEqual(viewport.width);
      expect(position?.top).toBeGreaterThanOrEqual(0);
      expect((position?.top ?? 0) + surface.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(resolveElementPropertyToolbarPosition({ selection: { left: 610, top: 100, width: 100, height: 50 }, viewport }, surface)).toBeNull();
  });

  it('选区比可视区高且顶部滚出时，浮条停在命令条下方而不是被夹到顶边', () => {
    const reservedTop = 56;
    for (const selection of [
      { left: 100, top: -900, width: 400, height: 2000 },
      { left: 100, top: -200, width: 400, height: 230 },
    ]) {
      const position = resolveElementPropertyToolbarPosition({ selection, viewport, reservedTop }, surface);
      expect(position?.top).toBeGreaterThanOrEqual(reservedTop);
      expect((position?.top ?? 0) + surface.height).toBeLessThanOrEqual(viewport.height);
    }
  });
});

