// @vitest-environment jsdom
import { installGridIpcBridge } from './fixtures/baseGridIpc';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import * as models from '@plugin/renderer/modelConfiguration';
import * as workspace from '@plugin/renderer/workspaceRuntime';
import { baseWorkspace } from './fixtures/baseProject';
import { readBaseContent } from '../base/src/backend/features/baseDocument/content';
import { baseFileHandler } from '../base/src/renderer/features/baseDocument/fileHandler';
import BaseDocumentPage from '../base/src/renderer/features/baseDocument/BaseDocumentPage.vue';
import {
  createBaseRendererRowSource,
  readCurrentLayout,
  saveViewSettings,
} from '../base/src/renderer/features/rowWindowTransport';

const handlers = new Map<string, BackendPluginIpcHandler>();
beforeEach(() => {
  vi.spyOn(models, 'readGenerationAvailability').mockResolvedValue({
    text: { available: true },
    image: { available: true, shape: 'size' },
  });
  vi.spyOn(models, 'subscribeModelConfigurationChanges').mockReturnValue(() => {});
  installGridIpcBridge(handlers);
});
afterEach(() => vi.unstubAllGlobals());
vi.mock('@plugin/renderer/pluginPushClient', () => ({ onRendererPluginPush: () => () => {} }));

/**
 * 表格页有两种读行的入口：网格、看板、画廊按当前视图读；详情另有按给定查询读的入口。
 * 这里在真实 SQLite 上走整页：被视图筛掉的记录要能按全表打开，分组视图里详情的上下条要按屏幕顺序。
 */
it('opens a record the grouped view filters out and pages the detail in on-screen group order', async () => {
  const p = await baseWorkspace();
  const session = { type: 'base', documentId: p.tableId };
  const app = createApp(BaseDocumentPage).use(createPinia());
  const node = document.createElement('main');
  document.body.append(node);
  try {
    p.plugin.ipc?.register({ getServices: () => p.context }, (_id, ch, h) => handlers.set(ch, h));
    const source = createBaseRendererRowSource();
    let revision = 0;
    async function textColumn(name: string) {
      const column = await source.columnOperations.apply({
        kind: 'create',
        containerId: p.tableId,
        viewId: null,
        expectedLayoutRevision: revision++,
        name,
        type: 'text',
      });
      if (!column.ok) throw new Error(column.message);
      return column.result.columnId;
    }
    const name = await textColumn('名称'),
      kind = await textColumn('分类'),
      stage = await textColumn('阶段');
    const rows = new Map<string, string>();
    let after: string | null = null;
    for (const [title, group, state] of [
      ['甲', '乙类', '进行中'],
      ['乙', '甲类', '进行中'],
      ['丙', '乙类', '已结束'],
      ['丁', '乙类', '进行中'],
    ] as const) {
      const added = await source.operations.addRow({
        containerId: p.tableId,
        afterRowId: after,
        cells: { [name]: title, [kind]: group, [stage]: state },
      });
      if (!added.ok) throw new Error(added.message);
      rows.set(title, added.result.rowId);
      after = added.result.rowId;
    }
    const saved = await saveViewSettings({
      containerId: p.tableId,
      viewId: null,
      expectedLayoutRevision: (await readCurrentLayout(p.tableId)).revision,
      patch: {
        group: { columnId: kind },
        filter: { kind: 'all', terms: [{ kind: 'equals', fieldId: stage, value: '进行中' }] },
      },
    });
    expect(saved).toMatchObject({ ok: true });

    vi.spyOn(workspace, 'readWorkspaceDocument').mockImplementation(async () => ({
      success: true,
      data: { content: readBaseContent(p.hookDb, p.tableId) },
    }));
    vi.spyOn(workspace, 'notifyWorkspaceDocumentOpened').mockResolvedValue({ success: true });
    vi.spyOn(workspace, 'subscribeWorkspaceMutations').mockReturnValue(() => {});
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(420);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);

    // 从别处跳到“丙”：它被当前视图筛掉，详情仍要按全表读出这一条，并说明它不在当前结果里。
    await baseFileHandler.open({ ...session, payload: { navigationParameters: { recordId: rows.get('丙') } } });
    app.mount(node);
    const title = () => node.querySelector('[data-detail-title]')?.textContent?.trim();
    const position = () => node.querySelector('[data-detail-position]')?.textContent ?? '';
    await vi.waitFor(() => expect(title()).toBe('丙'));
    await vi.waitFor(() => expect(position()).toContain('不在当前结果中'));
    node.querySelector<HTMLButtonElement>('[data-detail-close]')?.click();

    // 组按首次出现排：屏幕上先“乙类”组（甲、丁），再“甲类”组（乙）。详情的位置和上下条按屏幕顺序走，
    // 不按录入顺序（甲、乙、丁）：从甲往下一条应到丁，不是乙。
    await vi.waitFor(() => expect(node.querySelectorAll('[data-group-header]')).toHaveLength(2));
    const cellOf = (title: string) =>
      node.querySelector<HTMLElement>(
        `[role=gridcell][data-row-id="${rows.get(title)}"][data-column-id="${name}"]`
      );
    await vi.waitFor(() => expect(cellOf('乙')?.textContent).toContain('乙'));
    const onScreen = [...node.querySelectorAll<HTMLElement>(`[role=gridcell][data-column-id="${name}"]`)]
      .map(cell => cell.textContent?.trim());
    expect(onScreen).toEqual(['甲', '丁', '乙']);
    cellOf('甲')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    cellOf('甲')?.closest('.base-grid__row')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await nextTick();
    node.querySelector<HTMLButtonElement>('[data-row-action="expand-detail"]')?.click();
    await vi.waitFor(() => expect(title()).toBe('甲'));
    await vi.waitFor(() => expect(position()).toContain('1 / 3'));
    node.querySelector<HTMLButtonElement>('[data-detail-nav=next]')?.click();
    await vi.waitFor(() => expect(title()).toBe('丁'));
    expect(position()).toContain('2 / 3');
    node.querySelector<HTMLButtonElement>('[data-detail-nav=next]')?.click();
    await vi.waitFor(() => expect(title()).toBe('乙'));
    expect(position()).toContain('3 / 3');
  } finally {
    app.unmount();
    node.remove();
    await baseFileHandler.close?.(session);
    handlers.clear();
    vi.restoreAllMocks();
    p.close();
  }
});
