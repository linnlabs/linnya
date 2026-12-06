import type { CanvasRectangle } from '../../../shared';
import type { CanvasMapLabelNeighborIndex } from '../definitions/canvasMapLabels';

/** 横带高度（屏幕 px）：一行概览标题只跨一两条带。 */
const BAND = 32;

/**
 * 概览标题的右邻查询：标题可以伸进右侧空白，碰到右边相邻的卡就截在它左边缘之前，
 * 否则相邻标题首尾相接读成一串，排在后面的标题还会因互相避让整个消失。
 * 屏幕矩形按横带分桶、桶内按左边缘排序；查询时二分到锚点右侧第一张，向右扫到够不着为止，
 * 第一张与标题行上下相交的就是这条带里最近的右邻。每次重画建一次，12k 张卡也只是一次排序。
 */
export function createCanvasMapLabelNeighborIndex(
  rectangles: readonly CanvasRectangle[]
): CanvasMapLabelNeighborIndex {
  const bands = new Map<number, CanvasRectangle[]>();
  for (const rectangle of rectangles) {
    const last = Math.floor((rectangle.y + rectangle.height) / BAND);
    for (let band = Math.floor(rectangle.y / BAND); band <= last; band++) {
      const list = bands.get(band);
      if (list) list.push(rectangle);
      else bands.set(band, [rectangle]);
    }
  }
  for (const list of bands.values()) list.sort((a, b) => a.x - b.x);
  return {
    nearestRight({ x, y, height, reach, owner }) {
      let nearest: number | null = null;
      const last = Math.floor((y + height) / BAND);
      for (let band = Math.floor(y / BAND); band <= last; band++) {
        const list = bands.get(band);
        if (!list) continue;
        let low = 0,
          high = list.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (list[middle].x > x) high = middle;
          else low = middle + 1;
        }
        for (let index = low; index < list.length; index++) {
          const other = list[index];
          if (other.x >= x + reach || (nearest !== null && other.x >= nearest)) break;
          // 自己框里的卡（分区的成员）不算右邻：分区标题本来就压在成员卡上方的标题栏里。
          if (contains(owner, other)) continue;
          if (other.y < y + height && other.y + other.height > y) {
            nearest = other.x;
            break;
          }
        }
      }
      return nearest;
    },
  };
}

function contains(outer: CanvasRectangle, inner: CanvasRectangle): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
