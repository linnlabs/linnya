import type { JsonValue } from '@app/schemas';
import { clamp } from '@linnya/foundation';
import {
  DEFAULT_MAX_PHYSICAL_BODY_HEIGHT,
  computeCardFieldsBlockHeight,
  parseAssetsValue,
  type BaseGridColumn,
  type GridGroupSection,
} from '../../grid';
import type { BaseGalleryImageColumn } from '../definitions/galleryTypes';

/**
 * 卡片宽度固定，可用宽度只决定每行放几张。
 * 若把卡片拉满整行，开关侧栏的动画里每跨过一次列数门槛，卡片就突然变宽或变窄。
 */
export const GALLERY_CARD_WIDTH_PX = 236;
export const GALLERY_CARD_GAP_PX = 16;
export const GALLERY_GROUP_HEADER_HEIGHT_PX = 36;
const GALLERY_GROUP_HEADER_GAP_PX = 10;
const GALLERY_GROUP_SECTION_GAP_PX = 12;
// 封面高度 148px + 底边线 1px；正文基础高度含卡片上下边框(2) + 内边距(20) + 标题行高(20) + 余量(6)。
const GALLERY_COVER_HEIGHT_PX = 149;
const GALLERY_BODY_BASE_HEIGHT_PX = 48;

export function isGalleryImageColumn(column: BaseGridColumn): column is BaseGalleryImageColumn {
  return column.type === 'image';
}

export function listGalleryImageColumns(
  columns: readonly BaseGridColumn[]
): readonly BaseGalleryImageColumn[] {
  return columns.filter(isGalleryImageColumn);
}

/**
 * 解析封面图片列：传入 `null` 表示用户明确关闭封面；`undefined` 时自动选第一列图片列。
 */
export function resolveGalleryCoverColumn(
  columns: readonly BaseGridColumn[],
  requestedCoverColumnId: string | null | undefined
): BaseGalleryImageColumn | null {
  if (requestedCoverColumnId === null) return null;
  const imageCols = listGalleryImageColumns(columns);
  if (imageCols.length === 0) return null;
  if (requestedCoverColumnId !== undefined) {
    return imageCols.find(col => col.id === requestedCoverColumnId) ?? imageCols[0];
  }
  return imageCols[0];
}

export { resolveCardFields as resolveGalleryCardColumns } from '../../../shared/functions/cardFields';

/**
 * 取图片列单元格的封面资产 ID（优先 `selectedAssetId`，否则取第一张）与总张数。
 */
export function extractGalleryCoverAsset(value: JsonValue | undefined): {
  readonly assetId: string | null;
  readonly totalCount: number;
} {
  const parsed = parseAssetsValue(value);
  if (!parsed || parsed.assetIds.length === 0) {
    return { assetId: null, totalCount: 0 };
  }
  const coverId =
    parsed.selectedAssetId && parsed.assetIds.includes(parsed.selectedAssetId)
      ? parsed.selectedAssetId
      : parsed.assetIds[0];
  return { assetId: coverId, totalCount: parsed.assetIds.length };
}

export function computeGalleryColumnsPerRow(viewportWidth: number): number {
  const safeWidth = Math.max(GALLERY_CARD_WIDTH_PX, viewportWidth);
  return Math.max(
    1,
    Math.floor((safeWidth + GALLERY_CARD_GAP_PX) / (GALLERY_CARD_WIDTH_PX + GALLERY_CARD_GAP_PX))
  );
}

export function computeGalleryCardRowPitch(hasCover: boolean, fieldCount: number): {
  readonly cardHeight: number;
  readonly rowPitch: number;
} {
  const { blockHeight } = computeCardFieldsBlockHeight(fieldCount);
  const cover = hasCover ? GALLERY_COVER_HEIGHT_PX : 0;
  const cardHeight = cover + GALLERY_BODY_BASE_HEIGHT_PX + blockHeight;
  return { cardHeight, rowPitch: cardHeight + GALLERY_CARD_GAP_PX };
}

export interface GalleryScrollScale {
  readonly isScaled: boolean;
  readonly physicalTotalHeight: number;
  readonly clampPhysical: (physicalTop: number) => number;
  readonly toLogical: (physicalTop: number) => number;
  readonly toPhysical: (logicalTop: number) => number;
}

/** 内容超过浏览器物理高度上限时，滚动条位置与内容位置按比例换算；没超过时两者相等。 */
export function resolveGalleryScrollScale(params: {
  readonly logicalTotalHeight: number;
  readonly rowPitch: number;
  readonly viewportHeight: number;
  readonly maxPhysicalHeight?: number;
}): GalleryScrollScale {
  const { logicalTotalHeight, maxPhysicalHeight = DEFAULT_MAX_PHYSICAL_BODY_HEIGHT } = params;
  const safeViewport = Math.max(params.rowPitch, params.viewportHeight);
  const isScaled = logicalTotalHeight > maxPhysicalHeight;
  const physicalTotalHeight = isScaled ? maxPhysicalHeight : logicalTotalHeight;
  const logicalMaxTop = Math.max(0, logicalTotalHeight - safeViewport);
  const physicalMaxTop = Math.max(0, physicalTotalHeight - safeViewport);
  const ratio = isScaled && physicalMaxTop > 0 ? logicalMaxTop / physicalMaxTop : 1;
  const clampPhysical = (top: number) => clamp(top, 0, physicalMaxTop);
  return {
    isScaled,
    physicalTotalHeight,
    clampPhysical,
    toLogical: top => clampPhysical(top) * ratio,
    toPhysical: top => clampPhysical(top / ratio),
  };
}

export interface GallerySectionSpan {
  readonly section: GridGroupSection;
  readonly headerTop: number;
  readonly cardsTop: number;
  readonly gridRowCount: number;
  readonly endBottom: number;
}

/** 分组画廊的纵向排布：分组头加组内多列卡片行。 */
export function layoutGallerySections(
  sections: readonly GridGroupSection[],
  columnsPerRow: number,
  rowPitch: number
): { readonly spans: readonly GallerySectionSpan[]; readonly logicalTotalHeight: number } {
  const spans: GallerySectionSpan[] = [];
  let cursorY = 0;
  for (const section of sections) {
    const headerTop = cursorY;
    cursorY += GALLERY_GROUP_HEADER_HEIGHT_PX;
    const gridRowCount =
      section.collapsed || section.visibleDataCount <= 0
        ? 0
        : Math.ceil(section.visibleDataCount / columnsPerRow);
    const cardsTop = cursorY + (gridRowCount > 0 ? GALLERY_GROUP_HEADER_GAP_PX : 0);
    if (gridRowCount > 0) cursorY = cardsTop + gridRowCount * rowPitch;
    spans.push({ section, headerTop, cardsTop, gridRowCount, endBottom: cursorY });
    cursorY += GALLERY_GROUP_SECTION_GAP_PX;
  }
  return { spans, logicalTotalHeight: Math.max(0, cursorY - GALLERY_GROUP_SECTION_GAP_PX) };
}

export interface GalleryVirtualRowSlot {
  readonly gridRowIndex: number;
  readonly firstRecordIndex: number;
  readonly recordCount: number;
  readonly physicalTop: number;
}

export interface GalleryVirtualWindow {
  readonly totalGridRows: number;
  readonly logicalTotalHeight: number;
  readonly physicalTotalHeight: number;
  readonly isScaled: boolean;
  readonly visibleFirstRecord: number;
  readonly visibleLastRecord: number;
  readonly renderFirstRecord: number;
  readonly renderLastRecord: number;
  readonly rowSlots: readonly GalleryVirtualRowSlot[];
}

/**
 * 画廊网格算术虚拟窗口计算：不建位置表，支持 10 万行（超物理高度上限时自动比例映射）O(1) 渲染。
 */
export function computeGalleryVirtualWindow(params: {
  readonly totalRows: number;
  readonly columnsPerRow: number;
  readonly rowPitch: number;
  readonly viewportHeight: number;
  readonly physicalScrollTop: number;
  readonly overscanRows?: number;
  readonly maxPhysicalHeight?: number;
}): GalleryVirtualWindow {
  const {
    totalRows,
    columnsPerRow,
    rowPitch,
    viewportHeight,
    physicalScrollTop,
    overscanRows = 3,
    maxPhysicalHeight = DEFAULT_MAX_PHYSICAL_BODY_HEIGHT,
  } = params;

  if (totalRows <= 0 || columnsPerRow <= 0 || rowPitch <= 0) {
    return {
      totalGridRows: 0,
      logicalTotalHeight: 0,
      physicalTotalHeight: 0,
      isScaled: false,
      visibleFirstRecord: 0,
      visibleLastRecord: -1,
      renderFirstRecord: 0,
      renderLastRecord: -1,
      rowSlots: [],
    };
  }

  const totalGridRows = Math.ceil(totalRows / columnsPerRow);
  const logicalTotalHeight = totalGridRows * rowPitch;
  const safeViewport = Math.max(rowPitch, viewportHeight);
  const scale = resolveGalleryScrollScale({
    logicalTotalHeight,
    rowPitch,
    viewportHeight,
    maxPhysicalHeight,
  });
  const { isScaled, physicalTotalHeight } = scale;
  const clampedPhysicalTop = scale.clampPhysical(physicalScrollTop);
  const logicalScrollTop = scale.toLogical(physicalScrollTop);

  const firstGridRow = Math.max(0, Math.min(totalGridRows - 1, Math.floor(logicalScrollTop / rowPitch)));
  const lastGridRow = Math.max(
    firstGridRow,
    Math.min(totalGridRows - 1, Math.ceil((logicalScrollTop + safeViewport) / rowPitch) - 1)
  );
  const renderFirstGridRow = Math.max(0, firstGridRow - overscanRows);
  const renderLastGridRow = Math.min(totalGridRows - 1, lastGridRow + overscanRows);

  const rowSlots: GalleryVirtualRowSlot[] = [];
  for (let gridRowIndex = renderFirstGridRow; gridRowIndex <= renderLastGridRow; gridRowIndex += 1) {
    const firstRecordIndex = gridRowIndex * columnsPerRow;
    const recordCount = Math.min(columnsPerRow, totalRows - firstRecordIndex);
    const logicalRowTop = gridRowIndex * rowPitch;
    const physicalTop = isScaled
      ? clampedPhysicalTop + (logicalRowTop - logicalScrollTop)
      : logicalRowTop;
    rowSlots.push({ gridRowIndex, firstRecordIndex, recordCount, physicalTop });
  }

  const visibleFirstRecord = firstGridRow * columnsPerRow;
  const visibleLastRecord = Math.min(totalRows - 1, (lastGridRow + 1) * columnsPerRow - 1);
  const renderFirstRecord = renderFirstGridRow * columnsPerRow;
  const renderLastRecord = Math.min(totalRows - 1, (renderLastGridRow + 1) * columnsPerRow - 1);

  return {
    totalGridRows,
    logicalTotalHeight,
    physicalTotalHeight,
    isScaled,
    visibleFirstRecord,
    visibleLastRecord,
    renderFirstRecord,
    renderLastRecord,
    rowSlots,
  };
}

export type GroupedGalleryVirtualSlot =
  | {
      readonly kind: 'group-header';
      readonly key: string;
      readonly section: GridGroupSection;
      readonly physicalTop: number;
    }
  | {
      readonly kind: 'card-row';
      readonly key: string;
      readonly section: GridGroupSection;
      readonly rowInGroupStart: number;
      readonly recordCount: number;
      readonly firstFlatIndex: number;
      readonly physicalTop: number;
    };

export interface GroupedGalleryVirtualWindow {
  readonly totalGridRows: number;
  readonly logicalTotalHeight: number;
  readonly physicalTotalHeight: number;
  readonly isScaled: boolean;
  readonly visibleFirstFlat: number;
  readonly visibleLastFlat: number;
  readonly renderFirstFlat: number;
  readonly renderLastFlat: number;
  readonly slots: readonly GroupedGalleryVirtualSlot[];
}

/**
 * 分组画廊虚拟窗口计算：与网格共用 `GridGroupSection` 分组段结构，按分组头 + 组内多列卡片行排布并按视口裁剪。
 */
export function computeGroupedGalleryVirtualWindow(params: {
  readonly sections: readonly GridGroupSection[];
  readonly columnsPerRow: number;
  readonly rowPitch: number;
  readonly viewportHeight: number;
  readonly physicalScrollTop: number;
  readonly overscanRows?: number;
  readonly maxPhysicalHeight?: number;
}): GroupedGalleryVirtualWindow {
  const {
    sections,
    columnsPerRow,
    rowPitch,
    viewportHeight,
    physicalScrollTop,
    overscanRows = 2,
    maxPhysicalHeight = DEFAULT_MAX_PHYSICAL_BODY_HEIGHT,
  } = params;

  if (sections.length === 0 || columnsPerRow <= 0 || rowPitch <= 0) {
    return {
      totalGridRows: 0,
      logicalTotalHeight: 0,
      physicalTotalHeight: 0,
      isScaled: false,
      visibleFirstFlat: 0,
      visibleLastFlat: -1,
      renderFirstFlat: 0,
      renderLastFlat: -1,
      slots: [],
    };
  }

  const { spans, logicalTotalHeight } = layoutGallerySections(sections, columnsPerRow, rowPitch);
  const totalGridRows = spans.reduce((sum, span) => sum + span.gridRowCount, 0);
  const safeViewport = Math.max(rowPitch, viewportHeight);
  const scale = resolveGalleryScrollScale({
    logicalTotalHeight,
    rowPitch,
    viewportHeight,
    maxPhysicalHeight,
  });
  const { isScaled, physicalTotalHeight } = scale;
  const clampedPhysicalTop = scale.clampPhysical(physicalScrollTop);
  const logicalScrollTop = scale.toLogical(physicalScrollTop);

  const visibleTop = logicalScrollTop;
  const visibleBottom = logicalScrollTop + safeViewport;
  const overscanPx = overscanRows * rowPitch;
  const renderTop = Math.max(0, visibleTop - overscanPx);
  const renderBottom = visibleBottom + overscanPx;

  const toPhysical = (logicalY: number) =>
    isScaled ? clampedPhysicalTop + (logicalY - logicalScrollTop) : logicalY;

  const slots: GroupedGalleryVirtualSlot[] = [];
  let visibleFirstFlat = Number.POSITIVE_INFINITY;
  let visibleLastFlat = -1;
  let renderFirstFlat = Number.POSITIVE_INFINITY;
  let renderLastFlat = -1;

  for (const span of spans) {
    if (span.endBottom < renderTop) continue;
    if (span.headerTop > renderBottom) break;

    const headerBottom = span.headerTop + GALLERY_GROUP_HEADER_HEIGHT_PX;
    if (headerBottom >= renderTop && span.headerTop <= renderBottom) {
      slots.push({
        kind: 'group-header',
        key: `gh:${span.section.keyId}`,
        section: span.section,
        physicalTop: toPhysical(span.headerTop),
      });
      renderFirstFlat = Math.min(renderFirstFlat, span.section.headerFlatIndex);
      renderLastFlat = Math.max(renderLastFlat, span.section.headerFlatIndex);
      if (headerBottom >= visibleTop && span.headerTop <= visibleBottom) {
        visibleFirstFlat = Math.min(visibleFirstFlat, span.section.headerFlatIndex);
        visibleLastFlat = Math.max(visibleLastFlat, span.section.headerFlatIndex);
      }
    }

    if (span.gridRowCount === 0) continue;
    const firstRenderRow = Math.max(
      0,
      Math.floor((renderTop - span.cardsTop) / rowPitch)
    );
    const lastRenderRow = Math.min(
      span.gridRowCount - 1,
      Math.ceil((renderBottom - span.cardsTop) / rowPitch) - 1
    );
    if (lastRenderRow < firstRenderRow) continue;

    for (let r = firstRenderRow; r <= lastRenderRow; r += 1) {
      const rowLogicalTop = span.cardsTop + r * rowPitch;
      const rowLogicalBottom = rowLogicalTop + rowPitch;
      const rowInGroupStart = r * columnsPerRow;
      const recordCount = Math.min(columnsPerRow, span.section.visibleDataCount - rowInGroupStart);
      if (recordCount <= 0) continue;
      const firstFlatIndex = span.section.firstDataFlatIndex + rowInGroupStart;
      const lastFlatIndex = firstFlatIndex + recordCount - 1;
      slots.push({
        kind: 'card-row',
        key: `gr:${span.section.keyId}:${r}`,
        section: span.section,
        rowInGroupStart,
        recordCount,
        firstFlatIndex,
        physicalTop: toPhysical(rowLogicalTop),
      });
      renderFirstFlat = Math.min(renderFirstFlat, firstFlatIndex);
      renderLastFlat = Math.max(renderLastFlat, lastFlatIndex);
      if (rowLogicalBottom >= visibleTop && rowLogicalTop <= visibleBottom) {
        visibleFirstFlat = Math.min(visibleFirstFlat, firstFlatIndex);
        visibleLastFlat = Math.max(visibleLastFlat, lastFlatIndex);
      }
    }
  }

  return {
    totalGridRows,
    logicalTotalHeight,
    physicalTotalHeight,
    isScaled,
    visibleFirstFlat: Number.isFinite(visibleFirstFlat) ? visibleFirstFlat : 0,
    visibleLastFlat,
    renderFirstFlat: Number.isFinite(renderFirstFlat) ? renderFirstFlat : 0,
    renderLastFlat,
    slots,
  };
}
