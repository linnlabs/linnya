import { describe, expect, it } from 'vitest';
import {
  COLLAPSED_PROJECT_ROW_HEIGHT,
  computeVirtualProjectWindow,
} from './projectListVirtualWindow';

function makeProjects(count: number) {
  return Array.from({ length: count }, (_, index) => ({ id: `p-${index}` }));
}

describe('computeVirtualProjectWindow', () => {
  it('未超过阈值时保留全量渲染，无上下占位高度', () => {
    const projects = makeProjects(30);
    const window = computeVirtualProjectWindow({
      projects,
      scrollTop: 0,
      viewportHeight: 600,
      isProjectExpanded: () => false,
    });
    expect(window.enabled).toBe(false);
    expect(window.items).toHaveLength(30);
    expect(window.beforeHeight).toBe(0);
    expect(window.afterHeight).toBe(0);
  });

  it('大量项目时只切出可视窗口加缓冲，且总高度恒等于全量高度', () => {
    const projects = makeProjects(740);
    const measured = new Map([['p-10', 220]]);
    const isExpanded = (id: string) => id === 'p-10';
    const expectedTotal = 739 * COLLAPSED_PROJECT_ROW_HEIGHT + 220;

    for (const scrollTop of [0, 1200, 12000, 30000]) {
      const window = computeVirtualProjectWindow({
        projects,
        scrollTop,
        viewportHeight: 680,
        isProjectExpanded: isExpanded,
        measuredHeights: measured,
      });
      expect(window.enabled).toBe(true);
      expect(window.items.length).toBeLessThan(60);
      const sliceHeight = window.items.reduce(
        (sum, item) => sum + (item.id === 'p-10' ? 220 : COLLAPSED_PROJECT_ROW_HEIGHT),
        0,
      );
      expect(window.beforeHeight + sliceHeight + window.afterHeight).toBe(expectedTotal);
    }
  });
});
