import { describe, expect, it } from 'vitest';
import { moveInGroupedGrid } from './moveInGroupedGrid';

function group(length: number): readonly number[] {
  return Array.from({ length }, (_, index) => index);
}

describe('moveInGroupedGrid', () => {
  it('左右逐个走，上下按同一列走到上一行、下一行', () => {
    const groups = [group(24), group(10)];
    expect(moveInGroupedGrid(groups, 9, 'ArrowRight')).toBe(10);
    expect(moveInGroupedGrid(groups, 9, 'ArrowLeft')).toBe(8);
    expect(moveInGroupedGrid(groups, 9, 'ArrowUp')).toBe(1);
    expect(moveInGroupedGrid(groups, 9, 'ArrowDown')).toBe(17);
    expect(moveInGroupedGrid(groups, 7, 'ArrowRight')).toBe(8);
    expect(moveInGroupedGrid(groups, 16, 'ArrowLeft')).toBe(15);
  });

  it('列数由网格决定：4 列 13 个时，从第二行往下走到最后一行唯一的一个', () => {
    expect(moveInGroupedGrid([group(13)], 5, 'ArrowUp', 4)).toBe(1);
    expect(moveInGroupedGrid([group(13)], 5, 'ArrowDown', 4)).toBe(9);
    expect(moveInGroupedGrid([group(13)], 9, 'ArrowDown', 4)).toBe(12);
  });

  it('上下跨组时落到相邻组最近一行的同一列，那行不够长就落到该行最后一个', () => {
    const downGroups = [group(16), group(3)];
    expect(moveInGroupedGrid(downGroups, 12, 'ArrowDown')).toBe(18);

    const upGroups = [group(3), group(16)];
    expect(moveInGroupedGrid(upGroups, 7, 'ArrowUp')).toBe(2);

    const regularGroups = [group(9), group(10)];
    expect(moveInGroupedGrid(regularGroups, 9, 'ArrowUp')).toBe(8);
    expect(moveInGroupedGrid(regularGroups, 10, 'ArrowUp')).toBe(8);
    expect(moveInGroupedGrid(regularGroups, 8, 'ArrowDown')).toBe(9);
  });

  it('Home/End 到整个分组网格的头尾，到边界不越界', () => {
    const groups = [group(10), group(24)];
    expect(moveInGroupedGrid(groups, 20, 'Home')).toBe(0);
    expect(moveInGroupedGrid(groups, 20, 'End')).toBe(33);
    expect(moveInGroupedGrid(groups, 0, 'ArrowLeft')).toBe(0);
    expect(moveInGroupedGrid(groups, 0, 'ArrowUp')).toBe(0);
    expect(moveInGroupedGrid(groups, 33, 'ArrowRight')).toBe(33);
    expect(moveInGroupedGrid(groups, 33, 'ArrowDown')).toBe(33);
  });
});
