// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { computeAnchoredPosition } from './computeAnchoredPosition';

describe('computeAnchoredPosition boundary', () => {
  it('指定 boundary 且左侧空间不足时，side: left 翻转到右侧并落在边界内', async () => {
    const boundary = document.createElement('div');
    boundary.style.overflow = 'hidden';
    const anchor = document.createElement('button');
    const floating = document.createElement('div');
    boundary.append(anchor);
    document.body.append(boundary, floating);

    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true });
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 900, configurable: true });
    boundary.getBoundingClientRect = () => new DOMRect(400, 0, 500, 600);
    anchor.getBoundingClientRect = () => new DOMRect(430, 100, 20, 24);
    floating.getBoundingClientRect = () => new DOMRect(0, 0, 180, 160);
    Object.defineProperty(floating, 'offsetWidth', { value: 180, configurable: true });
    Object.defineProperty(floating, 'offsetHeight', { value: 160, configurable: true });

    const placed = await computeAnchoredPosition(anchor, floating, {
      side: 'left',
      align: 'start',
      gap: 6,
      boundary,
    });

    expect(placed.side).toBe('right');
    expect(placed.left).toBeGreaterThanOrEqual(450);
  });
});
