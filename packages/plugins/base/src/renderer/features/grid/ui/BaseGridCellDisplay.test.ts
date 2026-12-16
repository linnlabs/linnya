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

/** 没有类别的状态（暂停、阻塞）不能被领取，不能画成待办的空心圆。 */
describe('BaseGridCellDisplay status without a category', () => {
  const statusColumn: BaseGridColumn = {
    id: 'c_status',
    label: '状态',
    type: 'status',
    width: 120,
    options: [
      { id: 'triage', name: '待分诊', category: 'triage', color: 'gray' },
      { id: 'ready', name: '可开工', category: 'todo', color: 'gray' },
      { id: 'paused', name: '暂停', color: 'orange' },
    ],
  };

  function iconOf(value: string) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridCellDisplay, {
          column: statusColumn,
          registration: resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'status'),
          value,
        }),
    });
    app.mount(host);
    const graphic = host.querySelector('.base-grid__status-graphic');
    const result = {
      category: graphic?.getAttribute('data-status-category'),
      icon: graphic?.querySelector('svg')?.getAttribute('data-icon'),
    };
    app.unmount();
    host.remove();
    return result;
  }

  it('draws a neutral dash for an uncategorized option and the open circle only for todo', () => {
    expect(iconOf('triage')).toEqual({ category: 'triage', icon: 'question' });
    expect(iconOf('ready')).toEqual({ category: 'todo', icon: 'progress-circle' });
    expect(iconOf('paused')).toEqual({ category: 'none', icon: 'subtract' });
  });
});
