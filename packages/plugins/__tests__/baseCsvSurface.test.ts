// @vitest-environment jsdom
import { createApp, effectScope, h, nextTick, shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { registerMessageCatalogs, useLocalizationStore } from '@app/localization';
import * as ipc from '@plugin/renderer/pluginIpcClient';
import * as push from '@plugin/renderer/pluginPushClient';
import CsvTransfer from '../base/src/renderer/features/csv/CsvTransfer.vue';
import { baseMessages } from '../base/src/renderer/features/localization/messages';
import { useCsvTransfer } from '../base/src/renderer/features/csv/useCsvTransfer';
import { csvMapping } from '../base/src/renderer/features/csv/csvPresentation';
import {
  clearTableUndoHistory,
  useTableUndoHistory,
} from '../base/src/renderer/features/grid';
import { createDevGridFixture } from '../base/src/renderer/dev/devGridAdapter';
import { CSV_UNDO_MAX_ROWS } from '../base/src/shared';
import { ref } from 'vue';
it('sends selected new CSV columns through a cloneable Desktop request and detaches progress on completion', async () => {
  const off = vi.fn(),
    watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(off);
  const calls: unknown[] = [];
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'status') {
        return {
          success: true,
          data: { state: 'finished', result: { ok: true, committed: 1, total: 1, skipped: [] } },
        };
      }
      return { success: true, data: null };
    });
  const scope = effectScope();
  try {
    const form = scope.run(() => useCsvTransfer({ containerId: 'quotes' }, key => key));
    if (!form) throw new Error('页面未打开');
    form.start('import');
    form.preview.value = {
      targets: [],
      revision: 0,
      count: 1,
      sample: [['00042']],
      issues: [],
      invalidCells: 0,
      columns: [{ name: '编号', action: 'createOrSkip', fieldId: null, type: 'text', plainPercentCells: 0 }],
    };
    form.choices.value = { 编号: 'create:text' };
    await form.run();
    expect(calls).toMatchObject([
      { op: 'import', createTypes: { 编号: 'text' } },
      { op: 'status' },
      { op: 'release' },
    ]);
    expect(form.error.value).toBe('');
    expect(form.committed.value).toBe(1);
    expect(off).toHaveBeenCalledOnce();
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('holds the import until plain numbers in a percent column have a reading, and sends the reading only while that column still maps to a percent field', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const calls: unknown[] = [];
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'status') {
        return {
          success: true,
          data: { state: 'finished', result: { ok: true, committed: 2, total: 2, skipped: [] } },
        };
      }
      return { success: true, data: null };
    });
  const scope = effectScope();
  try {
    const form = scope.run(() => useCsvTransfer({ containerId: 'quotes' }, key => key));
    if (!form) throw new Error('页面未打开');
    form.start('import');
    const preview = {
      targets: [
        { fieldId: 'share', label: '占比', type: 'percent' as const },
        { fieldId: 'note', label: '备注', type: 'text' as const },
      ],
      revision: 3,
      count: 2,
      sample: [['25'], ['12.5%']],
      issues: [],
      invalidCells: 0,
      columns: [
        { name: '占比', action: 'match' as const, fieldId: 'share', type: 'percent' as const, plainPercentCells: 1 },
      ],
    };
    form.initial.value = preview;
    form.preview.value = preview;
    expect(form.percentPending.value).toBe(true);
    form.setPercentReading('占比', 'tenths');
    expect(form.percentPending.value).toBe(true);
    form.setPercentReading('占比', 'percent');
    expect(form.percentPending.value).toBe(false);

    // 改映到文字列后读法不再发出（后端会拒绝指到非百分比列的读法），改回来又带上。
    expect(csvMapping({ 占比: 'field:note' }, { 占比: 'percent' }, preview)).not.toHaveProperty(
      'percentPlain'
    );
    expect(csvMapping({}, { 占比: 'percent' }, preview)).toMatchObject({
      percentPlain: { 占比: 'percent' },
    });
    await form.run();
    expect(calls[0]).toMatchObject({ op: 'import', percentPlain: { 占比: 'percent' } });
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('sends the same match column on preview and import, resets match when unmapped, and exposes structured import counts', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const calls: unknown[] = [];
  const basePreview = {
    targets: [
      { fieldId: 'code', label: '编号', type: 'text' as const, unique: true },
      { fieldId: 'title', label: '标题', type: 'text' as const, unique: false },
    ],
    revision: 4,
    count: 5,
    sample: [['B-001', '第一章']],
    issues: [],
    invalidCells: 0,
    issuesTotal: 0,
    conflictCount: 0,
    columns: [
      { name: '编号', action: 'match' as const, fieldId: 'code', type: 'text' as const, plainPercentCells: 0 },
      { name: '标题', action: 'match' as const, fieldId: 'title', type: 'text' as const, plainPercentCells: 0 },
    ],
  };
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      if (typeof payload === 'object' && payload && 'op' in payload) {
        if (payload.op === 'preview') {
          const matched = 'match' in payload && payload.match === 'code';
          return {
            success: true,
            data: matched
              ? { ...basePreview, createdCount: 2, updatedCount: 2, conflictCount: 1 }
              : basePreview,
          };
        }
        if (payload.op === 'status') {
          return {
            success: true,
            data: {
              state: 'finished',
              result: {
                ok: true,
                committed: 4,
                total: 5,
                createdCount: 2,
                updatedCount: 2,
                skipped: [
                  {
                    row: 4,
                    column: '编号',
                    code: 'invalid_match_value',
                    value: '',
                    reason: '匹配列必须填写非空值。',
                  },
                ],
              },
            },
          };
        }
      }
      return { success: true, data: null };
    });
  const scope = effectScope();
  try {
    const form = scope.run(() => useCsvTransfer({ containerId: 'drafts' }, key => key));
    if (!form) throw new Error('页面未打开');
    form.start('import');
    form.initial.value = basePreview;
    form.preview.value = basePreview;
    form.skipInvalid.value = true;

    await form.setMatch('code');
    expect(form.matchField.value).toBe('code');
    expect(form.skipInvalid.value).toBe(false);
    expect(calls[0]).toMatchObject({ op: 'preview', match: 'code' });

    form.skipInvalid.value = true;
    await form.run();
    expect(calls[1]).toMatchObject({ op: 'import', match: 'code', skipInvalidRows: true });
    expect(form.importResult.value).toEqual({ total: 5, created: 2, updated: 2, skipped: 1 });
    expect(form.mode.value).toBe('import');

    // 把匹配列改映成跳过时，自动回到不匹配全部新增。
    form.start('import');
    form.initial.value = basePreview;
    form.preview.value = basePreview;
    await form.setMatch('code');
    await form.setChoice('编号', 'skip');
    expect(form.matchField.value).toBeNull();
    expect(calls.at(-1)).not.toHaveProperty('match');
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('renders CsvTransfer match controls, multi-issue same cell, unlisted count, user_interface_required, and completion result in zh-CN and en-US', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const pinia = createPinia();
  setActivePinia(pinia);
  registerMessageCatalogs(baseMessages);
  const locStore = useLocalizationStore();
  locStore.setCurrentLocale('zh-CN');

  const secretRowId = 'row_secret_xyz';
  const uniqueFirst = {
    row: 3,
    column: '编号',
    value: 'B-003',
    code: 'unique_conflict',
    records: [{ rowId: secretRowId, title: null }],
    reason: `raw ${secretRowId}`,
  };
  const uniqueSecond = {
    row: 3,
    column: '编号',
    value: 'B-003',
    code: 'unique_conflict',
    line: 8,
    reason: 'raw line 8',
  };
  const claimBlocked = {
    row: 4,
    column: '状态',
    value: '已完成',
    code: 'user_interface_required',
    records: [{ rowId: `${secretRowId}_2`, title: '章节审校' }],
    reason: `raw claim ${secretRowId}_2`,
  };
  const basePreview = {
    targets: [
      { fieldId: 'code', label: '编号', type: 'text' as const, unique: true },
      { fieldId: 'status', label: '状态', type: 'status' as const, unique: false },
    ],
    revision: 7,
    count: 26,
    sample: [['B-003', '已完成']],
    columns: [
      { name: '编号', action: 'match' as const, fieldId: 'code', type: 'text' as const, plainPercentCells: 0 },
      { name: '状态', action: 'match' as const, fieldId: 'status', type: 'status' as const, plainPercentCells: 0 },
    ],
    invalidCells: 26,
    issuesTotal: 30,
    conflictCount: 26,
    createdCount: 0,
    updatedCount: 0,
    issues: [uniqueFirst, uniqueSecond, claimBlocked],
  };

  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      if (typeof payload === 'object' && payload && 'op' in payload) {
        if (payload.op === 'preview') {
          return { success: true, data: basePreview };
        }
        if (payload.op === 'status') {
          return {
            success: true,
            data: {
              state: 'finished',
              result: {
                ok: true,
                committed: 2,
                total: 4,
                createdCount: 1,
                updatedCount: 1,
                skipped: [
                  {
                    ...uniqueFirst,
                    reason: `${uniqueFirst.reason}；${uniqueSecond.reason}`,
                    issues: [uniqueFirst, uniqueSecond],
                  },
                  claimBlocked,
                ],
              },
            },
          };
        }
      }
      return { success: true, data: null };
    });

  const hostEl = document.createElement('div');
  document.body.appendChild(hostEl);
  const transfer = shallowRef<InstanceType<typeof CsvTransfer> | null>(null);
  const app = createApp({ render: () => h(CsvTransfer, { ref: transfer, containerId: 'tbl_1' }) });
  app.use(pinia);
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
  try {
    app.mount(hostEl);
    await nextTick();

    // 入口在表格页的“更多”菜单里，这里直接打开导入弹窗，选一个文件触发首次预检。
    transfer.value?.openImport();
    await nextTick();
    const input = document.body.querySelector<HTMLInputElement>('.base-csv__file-input');
    if (!input) throw new Error('未找到文件输入框');
    const file = new File(['编号,状态\nB-003,已完成\n'], 'update.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: async () => '编号,状态\nB-003,已完成\n' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-csv-summary="true"]')).not.toBeNull();
    });

    // 默认不匹配：不显示提示，统计省略为 0 的新增和更新。
    expect(document.body.querySelector('[data-csv-match-hint="true"]')).toBeNull();
    expect(document.body.querySelector('[data-csv-summary="true"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '26 条记录 · 跳过 26'
    );
    expect(document.body.querySelector('[data-csv-skip-invalid="true"]')?.textContent).toContain(
      '跳过以下 26 条记录，导入其余记录'
    );
    const issueItems = Array.from(
      document.body.querySelectorAll('[data-csv-issues="true"] > li'),
      el => el.textContent?.trim() ?? ''
    );
    // 3 条问题 + 1 条未列出提示（issuesTotal 30 - issues.length 3 = 27）。
    expect(issueItems).toHaveLength(4);
    expect(issueItems[0]).toContain('第 3 行 · 编号');
    expect(issueItems[0]).toContain('“未命名记录”');
    expect(issueItems[1]).toContain('与第 8 行的值相同');
    expect(issueItems[2]).toContain('第 4 行 · 状态');
    expect(issueItems[2]).toContain('“章节审校”');
    expect(issueItems[2]).toContain('结束当前领取');
    expect(issueItems[3]).toBe('另有 27 条未列出。');
    expect(issueItems.join('\n')).not.toContain(secretRowId);

    // 切到英文后所有界面文案切为英文。
    locStore.setCurrentLocale('en-US');
    await nextTick();
    expect(document.body.querySelector('[data-csv-summary="true"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '26 records · Skip 26'
    );
    expect(document.body.querySelector('[data-csv-issues-more="true"]')?.textContent?.trim()).toBe(
      '27 more not listed.'
    );

    // 勾选跳过并导入：完成页按新增/更新/跳过显示，且 skipped[].issues 不重复顶层。
    locStore.setCurrentLocale('zh-CN');
    await nextTick();
    const checkbox = document.body.querySelector<HTMLInputElement>('[data-csv-skip-invalid="true"] input');
    if (!checkbox) throw new Error('未找到跳过复选框');
    checkbox.click();
    await nextTick();
    const footerButtons = document.body.querySelectorAll<HTMLButtonElement>('.base-csv__footer button');
    footerButtons[footerButtons.length - 1].click();
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-csv-result-summary="true"]')).not.toBeNull();
    });
    expect(
      document.body.querySelector('[data-csv-result-summary="true"]')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toBe('4 条记录 · 新增 1 · 更新 1 · 跳过 2');
    const resultIssues = Array.from(
      document.body.querySelectorAll('[data-csv-result-issues="true"] > li'),
      el => el.textContent?.trim() ?? ''
    );
    // 第 3 行有两条（只展示 issues，不重复顶层），第 4 行有 1 条，共 3 条。
    expect(resultIssues).toHaveLength(3);
    expect(resultIssues.join('\n')).not.toContain(secretRowId);
  } finally {
    locStore.setCurrentLocale('zh-CN');
    app.unmount();
    hostEl.remove();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('shows the localized cannot-undo hint in preview only when records to import exceed CSV_UNDO_MAX_ROWS', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const pinia = createPinia();
  setActivePinia(pinia);
  registerMessageCatalogs(baseMessages);
  const locStore = useLocalizationStore();
  locStore.setCurrentLocale('zh-CN');

  let previewCount = CSV_UNDO_MAX_ROWS + 1;
  let conflictCount = 0;
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'preview') {
        return {
          success: true,
          data: {
            targets: [{ fieldId: 'c1', label: '标题', type: 'text' as const }],
            revision: 1,
            count: previewCount,
            sample: [['行 1']],
            issues: [],
            invalidCells: conflictCount,
            issuesTotal: conflictCount,
            conflictCount,
            columns: [
              { name: '标题', action: 'match' as const, fieldId: 'c1', type: 'text' as const, plainPercentCells: 0 },
            ],
          },
        };
      }
      return { success: true, data: null };
    });

  const hostEl = document.createElement('div');
  document.body.appendChild(hostEl);
  const transfer = shallowRef<InstanceType<typeof CsvTransfer> | null>(null);
  const app = createApp({ render: () => h(CsvTransfer, { ref: transfer, containerId: 'tbl_limit' }) });
  app.use(pinia);
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
  try {
    app.mount(hostEl);
    await nextTick();
    transfer.value?.openImport();
    await nextTick();

    const pickFile = async (name: string) => {
      const input = document.body.querySelector<HTMLInputElement>('.base-csv__file-input');
      if (!input) throw new Error('未找到文件输入框');
      const file = new File(['标题\n行 1\n'], name, { type: 'text/csv' });
      Object.defineProperty(file, 'text', { value: async () => '标题\n行 1\n' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await vi.waitFor(() => {
        expect(document.body.querySelector('[data-csv-summary="true"]')).not.toBeNull();
      });
    };

    // 5001 条待导入：中英文均显示无法撤销提示。
    await pickFile('big.csv');
    expect(document.body.querySelector('[data-csv-undo-limit-hint="true"]')?.textContent?.trim()).toBe(
      `超过 ${CSV_UNDO_MAX_ROWS} 条记录的导入无法撤销。`
    );
    locStore.setCurrentLocale('en-US');
    await nextTick();
    expect(document.body.querySelector('[data-csv-undo-limit-hint="true"]')?.textContent?.trim()).toBe(
      `Imports over ${CSV_UNDO_MAX_ROWS} records cannot be undone.`
    );

    // 5001 条总行数含 1 条跳过（实际导入 5000 条）：不显示无法撤销提示。
    locStore.setCurrentLocale('zh-CN');
    previewCount = CSV_UNDO_MAX_ROWS + 1;
    conflictCount = 1;
    await pickFile('boundary.csv');
    expect(document.body.querySelector('[data-csv-undo-limit-hint="true"]')).toBeNull();
  } finally {
    locStore.setCurrentLocale('zh-CN');
    app.unmount();
    hostEl.remove();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('records partial undo on cancelled CSV import and merges a resumed same-key import into one undo step', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const fixture = createDevGridFixture({ rows: 3, columns: 1, delayMs: 0, containerId: 'tbl_resume_undo' });
  const page = await fixture.source.readWindow({
    containerId: fixture.containerId,
    sorts: [],
    columnIds: fixture.columnIds,
    window: { kind: 'range', start: 0, limit: 3 },
  });
  const [r0, r1, r2] = page.rows;

  let attempt = 0;
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'status') {
        attempt += 1;
        if (attempt === 1) {
          return {
            success: true,
            data: {
              state: 'finished',
              result: {
                ok: false,
                code: 'cancelled',
                committed: 2,
                total: 3,
                message: '命令已取消。',
                skipped: [],
                undo: {
                  createdRows: [
                    { rowId: r0.rowId, version: r0.version },
                    { rowId: r1.rowId, version: r1.version },
                  ],
                  updatedCells: [],
                },
              },
            },
          };
        }
        return {
          success: true,
          data: {
            state: 'finished',
            result: {
              ok: true,
              committed: 3,
              total: 3,
              skipped: [],
              undo: {
                createdRows: [{ rowId: r2.rowId, version: r2.version }],
                updatedCells: [],
              },
            },
          },
        };
      }
      return { success: true, data: null };
    });

  const scope = effectScope();
  try {
    const history = scope.run(() =>
      useTableUndoHistory({
        containerId: ref(fixture.containerId),
        source: ref(fixture.source),
      })
    )!;
    const form = scope.run(() => useCsvTransfer({ containerId: fixture.containerId }, key => key))!;
    form.start('import');
    form.preview.value = {
      targets: [{ fieldId: 'c0', label: '名称', type: 'text' }],
      revision: 1,
      count: 3,
      sample: [['a'], ['b'], ['c']],
      issues: [],
      invalidCells: 0,
      columns: [{ name: '名称', action: 'match', fieldId: 'c0', type: 'text', plainPercentCells: 0 }],
    };

    // 第一次中途停止：已提交的 2 条立即进入撤销栈。
    await form.run();
    expect(form.error.value).toContain('命令已取消');
    expect(history.toolbarState.value.canUndo).toBe(true);

    // 同键续传完成后与上一步合并：只按一次撤销即可把全部 3 条移入回收站。
    await form.run();
    expect(form.error.value).toBe('');
    const undoRes = await history.undo();
    expect(undoRes.appliedCount).toBe(3);
    expect(history.toolbarState.value.canUndo).toBe(false);
    expect(await fixture.source.count({ containerId: fixture.containerId, sorts: [] })).toBe(0);
  } finally {
    scope.stop();
    clearTableUndoHistory(fixture.containerId);
    host.mockRestore();
    watch.mockRestore();
  }
});
