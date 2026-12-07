import type { JsonValue } from '@app/schemas';
import {
  DEFAULT_MAX_PHYSICAL_BODY_HEIGHT,
  computeCardFieldsBlockHeight,
  parseAssetsValue,
  type BaseGridColumn,
} from '../../grid';
import type { BaseGalleryImageColumn } from '../definitions/galleryTypes';

export const GALLERY_MIN_CARD_WIDTH_PX = 236;
export const GALLERY_CARD_GAP_PX = 16;
// 封面高度 148px + 底边线 1px；正文基础高度含卡片上下边框(2) + 内边距(20) + 标题行高(20) + 余量(6)。
const GALLERY_COVER_HEIGHT_PX = 149;
const GALLERY_BODY_BASE_HEIGHT_PX = 48;
const DEFAULT_MAX_CARD_FIELDS = 3;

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

export function resolveGalleryCardColumns(
  columns: readonly BaseGridColumn[],
  coverColumnId: string | null,
  requestedCardColumnIds?: readonly string[]
): readonly BaseGridColumn[] {
  const titleId = columns[0]?.id ?? null;
  const eligible = columns.filter(col => col.id !== titleId && col.id !== coverColumnId);
  if (requestedCardColumnIds !== undefined) {
    const byId = new Map(eligible.map(col => [col.id, col]));
    const picked: BaseGridColumn[] = [];
    const seen = new Set<string>();
    for (const id of requestedCardColumnIds) {
      if (seen.has(id)) continue;
      const col = byId.get(id);
      if (!col) continue;
      seen.add(id);
      picked.push(col);
    }
    return picked;
  }
  return eligible.slice(0, DEFAULT_MAX_CARD_FIELDS);
}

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
  const safeWidth = Math.max(GALLERY_MIN_CARD_WIDTH_PX, viewportWidth);
  return Math.max(
    1,
    Math.floor((safeWidth + GALLERY_CARD_GAP_PX) / (GALLERY_MIN_CARD_WIDTH_PX + GALLERY_CARD_GAP_PX))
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
  const isScaled = logicalTotalHeight > maxPhysicalHeight;
  const physicalTotalHeight = isScaled ? maxPhysicalHeight : logicalTotalHeight;

  const logicalMaxTop = Math.max(0, logicalTotalHeight - safeViewport);
  const physicalMaxTop = Math.max(0, physicalTotalHeight - safeViewport);
  const clampedPhysicalTop = Math.max(0, Math.min(physicalMaxTop, physicalScrollTop));
  const logicalScrollTop =
    isScaled && physicalMaxTop > 0
      ? (clampedPhysicalTop / physicalMaxTop) * logicalMaxTop
      : clampedPhysicalTop;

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
