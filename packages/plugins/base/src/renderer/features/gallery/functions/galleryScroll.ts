import type { GridGroupSection } from '../../grid';
import { layoutGallerySections, resolveGalleryScrollScale } from './galleryModel';

/** 一次画廊排布的全部输入。`sections` 为 `null` 表示没有分组。 */
export interface GalleryScrollLayout {
  readonly totalRows: number;
  readonly sections: readonly GridGroupSection[] | null;
  readonly columnsPerRow: number;
  readonly rowPitch: number;
  readonly viewportHeight: number;
  readonly maxPhysicalHeight?: number;
}

/** 视口顶边对着哪一项，以及顶边落在该项所在行的第几像素。分组时编号含分组头。 */
export interface GalleryScrollAnchor {
  readonly index: number;
  readonly offset: number;
}

function resolveLayoutScale(layout: GalleryScrollLayout) {
  const logicalTotalHeight = layout.sections
    ? layoutGallerySections(layout.sections, layout.columnsPerRow, layout.rowPitch)
        .logicalTotalHeight
    : Math.ceil(layout.totalRows / layout.columnsPerRow) * layout.rowPitch;
  return resolveGalleryScrollScale({ ...layout, logicalTotalHeight });
}

/** 某一项所在行的顶边位置；该项不在当前排布里（越界、所在组已折叠）时返回 `null`。 */
function locateRowTop(layout: GalleryScrollLayout, index: number): number | null {
  const { columnsPerRow, rowPitch } = layout;
  if (!layout.sections) {
    if (index < 0 || index >= layout.totalRows) return null;
    return Math.floor(index / columnsPerRow) * rowPitch;
  }
  for (const span of layoutGallerySections(layout.sections, columnsPerRow, rowPitch).spans) {
    if (index === span.section.headerFlatIndex) return span.headerTop;
    const inGroup = index - span.section.firstDataFlatIndex;
    if (span.gridRowCount > 0 && inGroup >= 0 && inGroup < span.section.visibleDataCount) {
      return span.cardsTop + Math.floor(inGroup / columnsPerRow) * rowPitch;
    }
  }
  return null;
}

function captureAnchor(layout: GalleryScrollLayout, scrollTop: number): GalleryScrollAnchor {
  const { columnsPerRow, rowPitch } = layout;
  const top = resolveLayoutScale(layout).toLogical(scrollTop);
  if (!layout.sections) {
    const row = Math.floor(top / rowPitch);
    return { index: row * columnsPerRow, offset: top - row * rowPitch };
  }
  const { spans } = layoutGallerySections(layout.sections, columnsPerRow, rowPitch);
  const span = spans.filter(item => item.headerTop <= top).pop();
  if (!span) return { index: 0, offset: 0 };
  if (span.gridRowCount === 0 || top < span.cardsTop) {
    return { index: span.section.headerFlatIndex, offset: top - span.headerTop };
  }
  const row = Math.min(span.gridRowCount - 1, Math.floor((top - span.cardsTop) / rowPitch));
  return {
    index: span.section.firstDataFlatIndex + row * columnsPerRow,
    offset: top - span.cardsTop - row * rowPitch,
  };
}

function resolveAnchorScrollTop(
  layout: GalleryScrollLayout,
  anchor: GalleryScrollAnchor
): number | null {
  const rowTop = locateRowTop(layout, anchor.index);
  return rowTop === null ? null : resolveLayoutScale(layout).toPhysical(rowTop + anchor.offset);
}

/**
 * 每行张数变化后，让视口顶边仍对着原来那一项。
 *
 * 上一次的锚点要传回来：侧栏开一次要连续变好几档张数，每档都重新取“行首那张”会一路往前漂，
 * 关上侧栏就回不到原处。只有它仍能解释当前滚动位置（用户没有滚动过）时才沿用。
 */
export function reanchorGalleryScroll(params: {
  readonly before: GalleryScrollLayout;
  readonly after: GalleryScrollLayout;
  readonly scrollTop: number;
  readonly previousAnchor: GalleryScrollAnchor | null;
}): { readonly anchor: GalleryScrollAnchor; readonly scrollTop: number } {
  const { before, after, scrollTop, previousAnchor } = params;
  const expectedTop = previousAnchor ? resolveAnchorScrollTop(before, previousAnchor) : null;
  // 浏览器会把滚动位置对齐到设备像素，允许不足 1px 的差。
  const anchor =
    previousAnchor && expectedTop !== null && Math.abs(expectedTop - scrollTop) < 1
      ? previousAnchor
      : captureAnchor(before, scrollTop);
  return { anchor, scrollTop: resolveAnchorScrollTop(after, anchor) ?? scrollTop };
}

/** 让某一项完整可见所需的最小滚动；该项不在当前排布里时返回 `null`。 */
export function resolveGalleryRevealScrollTop(
  layout: GalleryScrollLayout,
  params: { readonly index: number; readonly cardHeight: number; readonly scrollTop: number }
): number | null {
  const rowTop = locateRowTop(layout, params.index);
  if (rowTop === null) return null;
  const scale = resolveLayoutScale(layout);
  const viewTop = scale.toLogical(params.scrollTop);
  if (rowTop < viewTop) return scale.toPhysical(rowTop);
  if (rowTop + params.cardHeight > viewTop + layout.viewportHeight) {
    return scale.toPhysical(Math.max(0, rowTop + layout.rowPitch - layout.viewportHeight));
  }
  return params.scrollTop;
}
