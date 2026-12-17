import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../../grid';
import {
  computeGalleryCardRowPitch,
  computeGalleryColumnsPerRow,
  computeGalleryVirtualWindow,
  extractGalleryCoverAsset,
  resolveGalleryCardColumns,
  resolveGalleryCoverColumn,
} from './galleryModel';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '任务标题', type: 'text', width: 180 },
  { id: 'c1', label: '预算', type: 'number', width: 110 },
  { id: 'c2', label: '状态', type: 'status', width: 120 },
  { id: 'c12', label: '候选图片', type: 'image', width: 132 },
  { id: 'c13', label: '参考图', type: 'image', width: 132 },
];

describe('galleryModel', () => {
  it('resolves cover image column and respects explicit null to hide cover', () => {
    expect(resolveGalleryCoverColumn(COLUMNS, undefined)?.id).toBe('c12');
    expect(resolveGalleryCoverColumn(COLUMNS, 'c13')?.id).toBe('c13');
    expect(resolveGalleryCoverColumn(COLUMNS, null)).toBeNull();
    expect(resolveGalleryCardColumns(COLUMNS, 'c0', 'c12').map(c => c.id)).toEqual(['c1', 'c2', 'c13']);
  });

  it('extracts selectedAssetId as cover first and falls back to first image or null placeholder', () => {
    expect(
      extractGalleryCoverAsset({
        kind: 'assets',
        assetIds: ['a1', 'a2', 'a3'],
        selectedAssetId: 'a2',
      })
    ).toEqual({ assetId: 'a2', totalCount: 3 });

    expect(
      extractGalleryCoverAsset({
        kind: 'assets',
        assetIds: ['a1', 'a2'],
        selectedAssetId: null,
      })
    ).toEqual({ assetId: 'a1', totalCount: 2 });

    expect(extractGalleryCoverAsset(null)).toEqual({ assetId: null, totalCount: 0 });
  });

  it('computes windowed card rows for 100,000 records with O(1) math and physical scaling when needed', () => {
    const cols = computeGalleryColumnsPerRow(1040);
    expect(cols).toBe(4);
    const { rowPitch } = computeGalleryCardRowPitch(true, 3);
    const win = computeGalleryVirtualWindow({
      totalRows: 100_000,
      columnsPerRow: cols,
      rowPitch,
      viewportHeight: 720,
      physicalScrollTop: 0,
      overscanRows: 2,
    });
    expect(win.totalGridRows).toBe(25_000);
    expect(win.visibleFirstRecord).toBe(0);
    expect(win.rowSlots.length).toBeLessThan(10);

    // 窄视口单列 10 万行触发物理高度缩放，拖到底部仍精确命中最后一条记录 99,999。
    const scaled = computeGalleryVirtualWindow({
      totalRows: 100_000,
      columnsPerRow: 1,
      rowPitch,
      viewportHeight: 720,
      physicalScrollTop: 12_000_000,
      overscanRows: 1,
      maxPhysicalHeight: 12_000_000,
    });
    expect(scaled.isScaled).toBe(true);
    expect(scaled.visibleLastRecord).toBe(99_999);
    expect(scaled.rowSlots[scaled.rowSlots.length - 1].firstRecordIndex).toBe(99_999);
  });
});
