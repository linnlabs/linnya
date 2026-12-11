import { clamp } from '@linnya/foundation';
import type { GridRowAxis } from '../definitions/gridRowAxis';
import type { GridGroupSection } from './gridGrouping';

/** 不分组时扁平行号就是序号。 */
export function createFlatRowAxis(rowCount: number): GridRowAxis {
  const count = Math.max(0, rowCount);
  const toRange = (index: number) => clamp(Math.floor(index), 0, Math.max(0, count - 1));
  return { count, ordinalOf: toRange, flatIndexOf: toRange };
}

/**
 * 分组时只数展开组的数据行。组数可能上万（按文字列分组），两个方向都用二分查找，
 * 预处理只在组布局变化时做一次。
 */
export function createGroupedRowAxis(sections: readonly GridGroupSection[]): GridRowAxis {
  const expanded = sections.filter(section => section.visibleDataCount > 0);
  const ordinalStarts: number[] = [];
  let count = 0;
  for (const section of expanded) {
    ordinalStarts.push(count);
    count += section.visibleDataCount;
  }

  return {
    count,
    ordinalOf(flatIndex) {
      if (count === 0) return 0;
      // 最后一个组头不晚于 flatIndex 的展开组。
      let lo = 0;
      let hi = expanded.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (expanded[mid].headerFlatIndex <= flatIndex) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (found < 0) return 0;
      const section = expanded[found];
      return ordinalStarts[found] + clamp(flatIndex - section.firstDataFlatIndex, 0, section.visibleDataCount - 1);
    },
    flatIndexOf(ordinal) {
      if (count === 0) return 0;
      const target = clamp(Math.floor(ordinal), 0, count - 1);
      let lo = 0;
      let hi = expanded.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (ordinalStarts[mid] <= target) lo = mid;
        else hi = mid - 1;
      }
      return expanded[lo].firstDataFlatIndex + (target - ordinalStarts[lo]);
    },
  };
}
