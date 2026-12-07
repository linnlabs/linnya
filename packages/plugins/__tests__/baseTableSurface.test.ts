// @vitest-environment jsdom

import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { registerMessageCatalogs, useLocalizationStore } from '@app/localization';
import { baseMessages } from '../base/src/renderer/features/localization/messages';
import BaseTable from '../base/src/renderer/features/baseDocument/BaseTable.vue';
import { createMemoryRowWindowSource } from '../base/src/renderer/dev/memoryRowWindowSource';

it('mounts the grid with named columns in the active language and keeps a columnless table off the record port', async () => {
  registerMessageCatalogs(baseMessages);
  const pinia = createPinia();
  useLocalizationStore(pinia).setCurrentLocale('en-US');
  const table = createMemoryRowWindowSource({ rows: 3, columns: 1, delayMs: 0 });
  const count = vi.spyOn(table.source, 'count');
  const render = (columnIds: readonly string[]) =>
    renderToString(
      createSSRApp({
        render: () =>
          h(BaseTable, {
            table: { ...table, columnIds },
            columns: [{ id: 'c0', label: 'Supplier', type: 'text', width: 170 }],
            emptyText: 'No columns yet',
          }),
      }).use(pinia)
    );
  expect(await render([])).toContain('No columns yet');
  expect(count).not.toHaveBeenCalled();
  const grid = await render(table.columnIds);
  expect(grid).toContain('Supplier');
  expect(grid).toContain('aria-label="View toolbar"');
  expect(grid).toContain('aria-label="Actions"');
  expect(grid).toContain('aria-label="Multidimensional table"');
  expect(count).toHaveBeenCalledOnce();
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
