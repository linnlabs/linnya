// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditorRegistrations';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import BaseGridCellDisplay from './BaseGridCellDisplay.vue';

const ratingColumn: BaseGridColumn = { id: 'c_rating', label: '评分', type: 'rating', width: 120 };

/**
 * 没评和 0 分要分得开：没评的格子带 empty 标记（平时不画星，悬停或选中才出现），
 * 0 分照常画出全部空星。
 */
describe('BaseGridCellDisplay rating', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function mountRating(value: JsonValue) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridCellDisplay, {
          column: ratingColumn,
          registration: resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'rating'),
          value,
        }),
    });
    app.mount(host);
    cleanups.push(() => {
      app.unmount();
      host.remove();
    });
    const rating = host.querySelector('[data-cell-kind="rating"]');
    if (!rating) throw new Error('rating cell not rendered');
    return {
      empty: rating.classList.contains('base-grid__cell-rating--empty'),
      stars: rating.querySelectorAll('.base-grid__rating-star').length,
      filled: rating.querySelectorAll('.base-grid__rating-star--filled').length,
    };
  }

  it('marks an unrated cell empty but keeps zero and scored cells drawn', () => {
    expect(mountRating(null)).toEqual({ empty: true, stars: 5, filled: 0 });
    expect(mountRating(0)).toEqual({ empty: false, stars: 5, filled: 0 });
    expect(mountRating(3)).toEqual({ empty: false, stars: 5, filled: 3 });
  });
});
