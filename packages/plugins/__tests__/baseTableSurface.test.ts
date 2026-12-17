// @vitest-environment jsdom

import { readRowsByQuery } from '../base/src/renderer/features/rowWindowTransport/queryRowReader';
import type { BaseRecoverableGenerationBatch } from '../base/src/shared/definitions/generation';
import type { BaseView } from '../base/src/shared/definitions/view';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalizationStore,
} from '@app/localization';
import { baseMessages } from '../base/src/renderer/features/localization/messages';
import { createBaseRendererRowSource } from '../base/src/renderer/features/rowWindowTransport';
import BaseTable from '../base/src/renderer/features/baseDocument/BaseTable.vue';
import { createMemoryRowWindowSource } from '../base/src/renderer/dev/memoryRowWindowSource';

afterEach(() => {
  unregisterMessageCatalogOwner(baseMessages.owner);
});

it('mounts the grid with named columns in the active language and keeps a columnless table off the record port', async () => {
  registerMessageCatalogs(baseMessages);
  const pinia = createPinia();
  useLocalizationStore(pinia).setCurrentLocale('en-US');
  const table = createMemoryRowWindowSource({ rows: 3, columns: 1, delayMs: 0 });
  const count = vi.spyOn(table.source, 'count');
  const render = (
    columnIds: readonly string[],
    view?: BaseView,
    withColumnOps = false
  ) =>
    renderToString(
      createSSRApp({
        render: () =>
          h(BaseTable, {
            tableRows: readRowsByQuery(table.source),
            table: {
              ...table,
              columnIds,
              source: withColumnOps
                ? {
                    ...table.source,
                    columnOperations: createBaseRendererRowSource().columnOperations,
                  }
                : table.source,
            },
            view,
            columns: [{ id: 'c0', label: 'Supplier', type: 'text', width: 170 }],
            tableColumns: [{ id: 'c0', label: 'Supplier', type: 'text', width: 170 }],
            rowHeight: 56,
            emptyText: 'No columns yet',
          }),
      }).use(pinia)
    );
  expect(await render([])).toContain('No columns yet');
  expect(count).not.toHaveBeenCalled();
  const grid = await render(table.columnIds);
  expect(grid).toContain('Supplier');
  expect(grid).toContain('Row height: Medium');
  expect(grid).toContain('aria-label="View toolbar"');
  expect(grid).toContain('aria-label="Record number"');
  expect(grid).not.toContain('aria-label="Actions"');
  expect(grid).toContain('aria-label="Multidimensional table"');
  expect(count).toHaveBeenCalledOnce();
  expect(grid).toContain('data-toolbar-trigger="columns"');
  const editableGrid = await render(table.columnIds, undefined, true);
  expect(editableGrid).toContain('aria-label="Actions"');
  for (const type of ['kanban', 'gallery'] as const) {
    const cards = await render(table.columnIds, {
      id: type,
      name: type,
      type,
      visibleColumns: [{ columnId: 'c0' }],
      order: { hasSort: false, sorts: [] },
      filter: { kind: 'all', terms: [] },
      group: null,
      rowHeight: 36,
    });
    expect(cards).toContain('data-toolbar-trigger="filter"');
    expect(cards).not.toContain('data-toolbar-trigger="columns"');
  }
});

it('keeps attachment identities in the media protocol and delegates a web link to the system browser', async () => {
  const { gridResources } = await import(
    '../base/src/renderer/features/baseDocument/gridResources'
  );
  const openExternalUrl = vi.fn(async (_url: string) => ({ success: true }));
  const failure = vi.fn();
  vi.stubGlobal('window', { electronAPI: { openExternalUrl } });
  try {
    const resources = gridResources(key => key, failure);
    const id = 'asset-蓝图';
    expect(resources.resolveAssetUrl(id)).toBe(
      `media://load/asset-image/${Buffer.from(id).toString('base64url')}`
    );
    await resources.openExternalUrl('javascript:void(0)');
    await resources.openExternalUrl('https://example.org/');
    expect(openExternalUrl.mock.calls).toEqual([['https://example.org/']]);
    expect(failure).not.toHaveBeenCalled();
    openExternalUrl.mockResolvedValueOnce({ success: false });
    await resources.openExternalUrl('https://example.org/');
    expect(failure).toHaveBeenCalledWith('base.document.linkUnavailable');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reattaches two document pages to one externally started batch and controls the original handle', async () => {
  const { createApp } = await import('vue');
  const push = await import('@plugin/renderer/pluginPushClient');
  const { generationOperations } = await import(
    '../base/src/renderer/features/rowWindowTransport/generation'
  );
  const { generationChanged } = await import('../base/src/shared/features/generation/messages');
  const listeners = new Set<(message: unknown) => void>();
  const memory = createMemoryRowWindowSource({ rows: 2, columns: 2, delayMs: 0 });
  const { containerId } = memory;
  const batchId = 'external-batch';
  let snapshots: readonly BaseRecoverableGenerationBatch[] = [];
  const update = (next: typeof snapshots) => {
    snapshots = next;
    listeners.forEach(notify => notify({ containerId }));
  };
  const running: BaseRecoverableGenerationBatch = {
    batchId,
    columnId: 'c1',
    kind: 'text',
    scope: { kind: 'empty' },
    progress: {
      state: 'running',
      inFlightCount: 1,
      items: [
        { id: 'r0', state: 'running' },
        { id: 'r1', state: 'queued' },
      ],
    },
    actions: { stop: true, resume: false, retry: false },
  };
  const stopped: BaseRecoverableGenerationBatch = {
    ...running,
    progress: {
      state: 'stopped',
      inFlightCount: 0,
      items: [
        { id: 'r0', state: 'failed', reason: 'network' },
        { id: 'r1', state: 'not_started' },
      ],
    },
    actions: { stop: false, resume: true, retry: true },
  };
  const stop = vi.fn(async () => update([stopped]));
  const retry = vi.fn(async () => {
    update([running]);
    return { status: 'started', batchId } as const;
  });
  const listRecoverable = vi.fn(async () => snapshots);
  const generation = {
    ...generationOperations,
    stop,
    retry,
    listRecoverable,
    async progress() {
      return (
        snapshots[0]?.progress ?? {
          state: 'finished' as const,
          inFlightCount: 0,
          items: running.progress.items.map(({ id }) => ({ id, state: 'completed' as const })),
        }
      );
    },
    async stale() {
      return { rows: [], nextOffset: null };
    },
  };
  const table = { ...memory, source: { ...memory.source, generation } };
  vi.spyOn(push, 'onRendererPluginPush').mockImplementation((_plugin, channel, listener) => {
    expect(channel).toBe(generationChanged);
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  // jsdom 没有布局，给可横滚的生成列一个实际可见的窗口。
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
  const pages = new Map<HTMLElement, ReturnType<typeof createApp>>();
  const mount = () => {
    const root = document.createElement('main');
    const app = createApp({
      render: () =>
        h(BaseTable, {
          table,
          tableRows: readRowsByQuery(table.source),
          emptyText: '',
          columns: [
            { id: 'c0', type: 'text', label: '题目', width: 160 },
            {
              id: 'c1',
              type: 'text',
              label: '摘要',
              width: 160,
              generation: {
                revision: 1,
                settings: { kind: 'text', template: '{{1}}', inputColumnIds: ['c0'] },
              },
            },
          ],
          tableColumns: [
            { id: 'c0', type: 'text', label: '题目', width: 160 },
            {
              id: 'c1',
              type: 'text',
              label: '摘要',
              width: 160,
              generation: {
                revision: 1,
                settings: { kind: 'text', template: '{{1}}', inputColumnIds: ['c0'] },
              },
            },
          ],
        }),
    }).use(createPinia());
    app.mount(root);
    pages.set(root, app);
    return root;
  };
  try {
    const first = mount();
    expect(first.querySelector('[data-generation-bar]')).toBeNull();
    update([running]);
    await vi.waitFor(() =>
      expect(first.querySelectorAll('[data-generation-bar-stop]')).toHaveLength(1)
    );
    pages.get(first)?.unmount();
    pages.delete(first);
    const reopened = mount(),
      second = mount();
    await vi.waitFor(() =>
      expect(reopened.querySelectorAll('[data-generation-bar-stop]')).toHaveLength(1)
    );
    await vi.waitFor(() =>
      expect(reopened.querySelectorAll('[data-generation-header-stop="c1"]')).toHaveLength(1)
    );
    reopened.querySelector<HTMLButtonElement>('[data-generation-header-stop="c1"]')?.click();
    await vi.waitFor(() =>
      expect(second.querySelectorAll('[data-generation-bar-retry]')).toHaveLength(1)
    );
    expect(stop.mock.calls).toEqual([[containerId, batchId]]);
    expect(reopened.querySelector('[data-generation-bar-continue]')).toBeTruthy();
    second.querySelector<HTMLButtonElement>('[data-generation-bar-retry]')?.click();
    await vi.waitFor(() =>
      expect(reopened.querySelectorAll('[data-generation-bar-stop]')).toHaveLength(1)
    );
    expect(retry.mock.calls).toEqual([[containerId, batchId, ['r0']]]);
    update([]);
    await vi.waitFor(() =>
      expect([...pages.keys()].every(p => !p.querySelector('[data-generation-bar]'))).toBe(true)
    );
  } finally {
    for (const app of pages.values()) app.unmount();
    vi.restoreAllMocks();
  }
  expect(listeners.size).toBe(0);
});

it('preloads record detail before mounting BaseRecordDetailPanel and keeps the same panel on repeated same-row clicks', async () => {
  const { createApp, nextTick } = await import('vue');
  const { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } = await import('@linnya/renderer-ui/localization');
  registerMessageCatalogs(baseMessages);
  const pinia = createPinia();
  useLocalizationStore(pinia).setCurrentLocale('zh-CN');

  const memory = createMemoryRowWindowSource({ rows: 3, columns: 2, delayMs: 0 });
  const locateSpy = vi.spyOn(memory.source, 'locate');

  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1100);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);

  const root = document.createElement('div');
  document.body.appendChild(root);
  const observedTitles: string[] = [];
  const observedPositions: string[] = [];
  const observer = new MutationObserver(() => {
    const title = root.querySelector('[data-detail-title="true"]')?.textContent?.trim();
    const pos = root.querySelector('[data-detail-position="true"]')?.textContent?.trim();
    if (title) observedTitles.push(title);
    if (pos) observedPositions.push(pos);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });

  const app = createApp({
    render: () =>
      h(BaseTable, {
        tableRows: readRowsByQuery(memory.source),
        table: {
          ...memory,
          columnIds: ['c0'],
          hiddenColumns: [{ id: 'c1', type: 'text', label: '隐藏列', width: 140 }],
        },
        view: {
          id: 'v_grid',
          name: '表格',
          type: 'grid',
          visibleColumns: [{ columnId: 'c0' }],
          order: { hasSort: false, sorts: [] },
          filter: { kind: 'all', terms: [] },
          group: null,
          rowHeight: 36,
        },
        columns: [{ id: 'c0', type: 'text', label: '标题', width: 180 }],
        tableColumns: [
          { id: 'c0', type: 'text', label: '标题', width: 180 },
          { id: 'c1', type: 'text', label: '隐藏列', width: 140 },
        ],
        emptyText: '',
      }),
  }).use(pinia);
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key, fallback) => fallback,
  });

  try {
    app.mount(root);
    await vi.waitFor(() => {
      expect(
        root.querySelector('[data-row-action="expand-detail"][data-row-id="r1"]')
      ).not.toBeNull();
    });

    const expandR1 = root.querySelector<HTMLButtonElement>(
      '[data-row-action="expand-detail"][data-row-id="r1"]'
    )!;
    locateSpy.mockClear();
    expandR1.click();

    await vi.waitFor(() => {
      expect(root.querySelector('[data-record-detail-panel="true"]')).not.toBeNull();
    });
    const firstPanel = root.querySelector('[data-record-detail-panel="true"]')!;
    expect(root.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
      '表格 · 第 2 / 3 条'
    );
    expect(root.querySelector('[data-detail-hidden-toggle="true"]')?.textContent).toContain(
      '1 个隐藏字段'
    );
    expect(observedTitles.some(t => t.includes('正在读取记录'))).toBe(false);
    expect(observedPositions.some(p => p.includes('不在当前结果中'))).toBe(false);
    expect(locateSpy).toHaveBeenCalledTimes(1);

    // 反复点击同一行（模拟重复点击与双击）不得重挂载，不得重新读取，不得闪烁。
    expandR1.click();
    expandR1.click();
    await nextTick();
    await Promise.resolve();
    expect(root.querySelector('[data-record-detail-panel="true"]')).toBe(firstPanel);
    expect(locateSpy).toHaveBeenCalledTimes(1);
    expect(observedTitles.some(t => t.includes('正在读取记录'))).toBe(false);
    expect(observedPositions.some(p => p.includes('不在当前结果中'))).toBe(false);

    // 切换到另一行 r0：仍保持同一面板节点原地切换。
    const expandR0 = root.querySelector<HTMLButtonElement>(
      '[data-row-action="expand-detail"][data-row-id="r0"]'
    )!;
    expandR0.click();
    await vi.waitFor(() => {
      expect(root.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
        '表格 · 第 1 / 3 条'
      );
    });
    expect(root.querySelector('[data-record-detail-panel="true"]')).toBe(firstPanel);
  } finally {
    observer.disconnect();
    app.unmount();
    root.remove();
    vi.restoreAllMocks();
  }
});
