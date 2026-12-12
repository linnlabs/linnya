import type { BaseWindowRow } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  CARD_MAX_VISIBLE_FIELDS,
  computeCardFieldsBlockHeight,
  resolveVisibleCardFields,
} from './cardFieldDisplay';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from './cellEditors';

describe('cardFieldDisplay', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c_text_empty', label: '空文字', type: 'text', width: 120 },
    { id: 'c_text_val', label: '说明', type: 'text', width: 120 },
    { id: 'c_num_zero', label: '数量', type: 'number', width: 100 },
    { id: 'c_num_null', label: '空数字', type: 'number', width: 100 },
    { id: 'c_check_false', label: '是否归档', type: 'checkbox', width: 90 },
    { id: 'c_check_null', label: '空勾选', type: 'checkbox', width: 90 },
    { id: 'c_multi_empty', label: '空标签', type: 'multi_select', width: 120 },
    { id: 'c_img_empty', label: '空图片', type: 'image', width: 120 },
    { id: 'c_rel_empty', label: '空关联', type: 'relation', width: 120 },
    { id: 'c_f1', label: '字段 1', type: 'text', width: 120 },
    { id: 'c_f2', label: '字段 2', type: 'text', width: 120 },
    { id: 'c_f3', label: '字段 3', type: 'text', width: 120 },
    { id: 'c_f4', label: '字段 4', type: 'text', width: 120 },
    { id: 'c_f5', label: '字段 5', type: 'text', width: 120 },
  ];

  it('drops empty fields across all types while keeping zero and boolean values', () => {
    const row: BaseWindowRow = {
      rowId: 'r0',
      version: 1,
      cells: {
        c_text_empty: '   ',
        c_text_val: '正式文案',
        c_num_zero: 0,
        c_num_null: null,
        c_check_false: false,
        c_check_null: null,
        c_multi_empty: [],
        c_img_empty: { kind: 'assets', assetIds: [] },
        c_rel_empty: { kind: 'records', targets: [] },
      },
    };
    const res = resolveVisibleCardFields({
      row,
      columns,
      editorRegistry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      translate: defaultGridMessageTranslate,
    });
    expect(res.visible.map(c => c.id)).toEqual(['c_text_val', 'c_num_zero', 'c_check_false']);
    expect(res.omittedCount).toBe(0);
  });

  it('caps visible fields at CARD_MAX_VISIBLE_FIELDS and reports omitted remainder', () => {
    const row: BaseWindowRow = {
      rowId: 'r1',
      version: 1,
      cells: {
        c_text_val: 'v1',
        c_num_zero: 0,
        c_check_false: true,
        c_f1: 'a',
        c_f2: 'b',
        c_f3: 'c',
        c_f4: 'd',
        c_f5: 'e',
      },
    };
    const res = resolveVisibleCardFields({
      row,
      columns,
      editorRegistry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      translate: defaultGridMessageTranslate,
    });
    expect(res.visible).toHaveLength(CARD_MAX_VISIBLE_FIELDS);
    expect(res.omittedCount).toBe(8 - CARD_MAX_VISIBLE_FIELDS);
  });

  it('computes non-clipping block height including overflow line when configured fields exceed cap', () => {
    const h0 = computeCardFieldsBlockHeight(0);
    const h3 = computeCardFieldsBlockHeight(3);
    const h6 = computeCardFieldsBlockHeight(6);
    const h11 = computeCardFieldsBlockHeight(11);

    expect(h0).toEqual({ cappedFieldCount: 0, hasOverflowRow: false, blockHeight: 0 });
    expect(h3.hasOverflowRow).toBe(false);
    expect(h6.hasOverflowRow).toBe(false);
    expect(h11.cappedFieldCount).toBe(CARD_MAX_VISIBLE_FIELDS);
    expect(h11.hasOverflowRow).toBe(true);
    expect(h11.blockHeight).toBeGreaterThan(h6.blockHeight);
  });
});
