// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import {
  FLOATING_TOOLBAR_DEFAULT_GAP,
  FLOATING_TOOLBAR_DEFAULT_MARGIN,
  FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
  resolveFloatingToolbarPosition,
} from './floatingToolbarPosition';

const EDITOR_BOUNDARY = { left: 260, top: 36, right: 920, bottom: 840 };
const TOOLBAR_SIZE = { width: 210, height: 37 };

describe('resolveFloatingToolbarPosition', () => {
  it('上方空间不足时翻转到选区下方且不进入编辑区上沿以外', () => {
    const pos = resolveFloatingToolbarPosition({
      selectionRect: { left: 300, top: 52, right: 456, bottom: 86 },
      preferredAboveRect: { left: 300, top: 52, right: 456, bottom: 156 },
      boundaryRect: EDITOR_BOUNDARY,
      toolbarSize: TOOLBAR_SIZE,
      gap: FLOATING_TOOLBAR_DEFAULT_GAP,
      preferredAboveGap: FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
    });

    expect(pos.top).toBe(86 + FLOATING_TOOLBAR_DEFAULT_GAP);
    expect(pos.top).toBeGreaterThanOrEqual(EDITOR_BOUNDARY.top + FLOATING_TOOLBAR_DEFAULT_MARGIN);
    expect(pos.left).toBe(300);
  });

  it('整张表滚出顶部但当前行上方仍有空间时，放在当前选区上方', () => {
    const pos = resolveFloatingToolbarPosition({
      selectionRect: { left: 300, top: 180, right: 456, bottom: 214 },
      preferredAboveRect: { left: 300, top: -60, right: 456, bottom: 320 },
      boundaryRect: EDITOR_BOUNDARY,
      toolbarSize: TOOLBAR_SIZE,
      gap: FLOATING_TOOLBAR_DEFAULT_GAP,
      preferredAboveGap: FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
    });

    expect(pos.top).toBe(180 - FLOATING_TOOLBAR_DEFAULT_GAP - TOOLBAR_SIZE.height);
    expect(pos.top).toBeGreaterThanOrEqual(EDITOR_BOUNDARY.top + FLOATING_TOOLBAR_DEFAULT_MARGIN);
  });

  it('选区高度撑满编辑区且上下都放不下时，贴编辑区上沿安全边距而不侵入标签栏', () => {
    const pos = resolveFloatingToolbarPosition({
      selectionRect: { left: 300, top: 52, right: 456, bottom: 825 },
      preferredAboveRect: { left: 300, top: 52, right: 456, bottom: 825 },
      boundaryRect: EDITOR_BOUNDARY,
      toolbarSize: TOOLBAR_SIZE,
      gap: FLOATING_TOOLBAR_DEFAULT_GAP,
      preferredAboveGap: FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
    });

    expect(pos.top).toBe(EDITOR_BOUNDARY.top + FLOATING_TOOLBAR_DEFAULT_MARGIN);
  });

  it('选区靠右时工具条左移收拢在编辑区右沿内', () => {
    const pos = resolveFloatingToolbarPosition({
      selectionRect: { left: 820, top: 200, right: 900, bottom: 234 },
      boundaryRect: EDITOR_BOUNDARY,
      toolbarSize: TOOLBAR_SIZE,
    });

    expect(pos.left + TOOLBAR_SIZE.width).toBeLessThanOrEqual(
      EDITOR_BOUNDARY.right - FLOATING_TOOLBAR_DEFAULT_MARGIN,
    );
    expect(pos.left).toBeGreaterThanOrEqual(EDITOR_BOUNDARY.left + FLOATING_TOOLBAR_DEFAULT_MARGIN);
  });
});
