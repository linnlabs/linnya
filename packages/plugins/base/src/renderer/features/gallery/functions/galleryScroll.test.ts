import { describe, expect, it } from 'vitest';
import type { GridGroupSection } from '../../grid';
import {
  reanchorGalleryScroll,
  resolveGalleryRevealScrollTop,
  type GalleryScrollAnchor,
  type GalleryScrollLayout,
} from './galleryScroll';

const ROW_PITCH = 144;

function layoutOf(
  columnsPerRow: number,
  overrides: Partial<GalleryScrollLayout> = {}
): GalleryScrollLayout {
  return {
    totalRows: 134,
    sections: null,
    columnsPerRow,
    rowPitch: ROW_PITCH,
    viewportHeight: 720,
    ...overrides,
  };
}

/** 侧栏动画里每行张数依次变化，返回最后的锚点与滚动位置。 */
function walkColumns(
  columns: readonly number[],
  scrollTop: number,
  overrides: Partial<GalleryScrollLayout> = {}
): { anchor: GalleryScrollAnchor | null; scrollTop: number } {
  let state: { anchor: GalleryScrollAnchor | null; scrollTop: number } = { anchor: null, scrollTop };
  for (let i = 1; i < columns.length; i += 1) {
    state = reanchorGalleryScroll({
      before: layoutOf(columns[i - 1], overrides),
      after: layoutOf(columns[i], overrides),
      scrollTop: state.scrollTop,
      previousAnchor: state.anchor,
    });
  }
  return state;
}

function group(
  groupIndex: number,
  headerFlatIndex: number,
  count: number,
  collapsed = false
): GridGroupSection {
  const visibleDataCount = collapsed ? 0 : count;
  return {
    groupIndex,
    key: `g${groupIndex}`,
    keyId: `g${groupIndex}`,
    count,
    collapsed,
    headerFlatIndex,
    dataStartIndex: 0,
    firstDataFlatIndex: headerFlatIndex + 1,
    visibleDataCount,
    endFlatIndex: headerFlatIndex + visibleDataCount,
  };
}

describe('galleryScroll', () => {
  it('开关侧栏时顶边对着同一张卡片，关上后回到原处', () => {
    // 2 列时第 34 行的首张是第 68 张，顶边落在该行第 104px。
    const opened = walkColumns([2, 3, 4], 34 * ROW_PITCH + 104);
    expect(opened.anchor).toEqual({ index: 68, offset: 104 });
    expect(Math.floor(opened.scrollTop / ROW_PITCH)).toBe(Math.floor(68 / 4));

    expect(walkColumns([2, 3, 4, 3, 2], 34 * ROW_PITCH + 104).scrollTop).toBe(34 * ROW_PITCH + 104);
  });

  it('中途滚动过就以新位置为准，不拉回旧锚点', () => {
    const opened = walkColumns([2, 4], 34 * ROW_PITCH);
    const scrolled = opened.scrollTop - 5 * ROW_PITCH;
    const closed = reanchorGalleryScroll({
      before: layoutOf(4),
      after: layoutOf(2),
      scrollTop: scrolled,
      previousAnchor: opened.anchor,
    });
    expect(closed.anchor.index).toBe((scrolled / ROW_PITCH) * 4);
  });

  it('高度超过浏览器上限、按比例换算时仍对着同一张卡片', () => {
    const overrides = { totalRows: 100_000, maxPhysicalHeight: 1_000_000 };
    const back = walkColumns([2, 3, 4, 3, 2], 400_000, overrides);
    expect(back.scrollTop).toBeCloseTo(400_000, 3);
  });

  it('分组后按组内位置对齐，折叠的组只算组头', () => {
    const sections = [group(0, 0, 10), group(1, 11, 40, true), group(2, 12, 60)];
    const opened = walkColumns([2, 3, 4], 2000, { sections });
    expect(opened.anchor && opened.anchor.index > sections[2].headerFlatIndex).toBe(true);
    expect(walkColumns([2, 3, 4, 3, 2], 2000, { sections }).scrollTop).toBe(2000);
  });

  it('分组后查找跳转按带组头的编号定位，折叠组里的卡片不跳', () => {
    const sections = [group(0, 0, 10), group(1, 11, 40, true), group(2, 12, 60)];
    const layout = layoutOf(2, { sections });
    const reveal = (index: number) =>
      resolveGalleryRevealScrollTop(layout, { index, cardHeight: 128, scrollTop: 0 });

    // 第一组：组头 36 + 间距 10 + 5 行卡片；中间的折叠组只有组头；组间距 12。
    const thirdGroupCardsTop = 36 + 10 + 5 * ROW_PITCH + 12 + 36 + 12 + 36 + 10;
    const row10 = thirdGroupCardsTop + 10 * ROW_PITCH;
    expect(reveal(sections[2].firstDataFlatIndex + 20)).toBe(row10 + ROW_PITCH - 720);
    expect(reveal(1)).toBe(0);
    expect(reveal(200)).toBeNull();
  });
});
