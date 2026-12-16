// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditConflict, GridEditSession } from '../functions/cellEditors';
import BaseGridCellEditor from './BaseGridCellEditor.vue';
import BaseGridEditorPopover from './BaseGridEditorPopover.vue';

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

describe('BaseGridConflictPanel (shared inline and popover conflict resolution)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    document.body.innerHTML = '';
  });

  it('renders secondary use-latest on left and primary use-mine on right in inline editor, supporting mouse and keyboard actions', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const conflictRef = shallowRef<GridEditConflict>({
      rowMissing: false,
      latestVersion: 5,
      latestValue: '远端新值',
      latestDisplay: '远端新值',
      message: '记录已被更新',
    });
    const events: string[] = [];

    const app = createApp({
      render: () =>
        h(BaseGridCellEditor, {
          draft: '本地草稿',
          inputMode: 'text',
          align: 'left',
          errorMessage: null,
          conflict: conflictRef.value,
          submitting: false,
          fieldLabel: '标题',
          onResolveConflictUseLatest: () => events.push('use-latest'),
          onResolveConflictUseMine: () => events.push('use-mine'),
        }),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await nextTick();

    // 冲突面板通过 Teleport 锚定在 body 顶层，避免被虚拟行层叠上下文或新增行底栏遮挡
    const panel = document.body.querySelector<HTMLElement>('[data-conflict-panel="true"]')!;
    expect(panel).not.toBeNull();
    expect(host.contains(panel)).toBe(false);
    expect(panel.getAttribute('role')).toBe('alert');
    expect(panel.querySelector('[data-conflict-latest="true"]')?.textContent?.trim()).toBe('远端新值');
    expect(panel.querySelector('[data-conflict-draft="true"]')?.textContent?.trim()).toBe('本地草稿');

    // 按钮顺序：左次要（用最新的），右主要（用我的）
    const actionButtons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[data-conflict-action]')
    );
    expect(actionButtons.map(b => b.dataset.conflictAction)).toEqual(['use-latest', 'use-mine']);
    // 按下按钮不抢走编辑器焦点，避免失焦提交在点击处理前重新进入提交中。
    for (const button of actionButtons) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      button.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
    }

    // 鼠标点击“用我的”
    actionButtons[1]!.click();
    await nextTick();
    expect(events).toEqual(['use-mine']);

    // 键盘聚焦“用最新的”并按 Enter 触发
    actionButtons[0]!.focus();
    expect(document.activeElement).toBe(actionButtons[0]);
    actionButtons[0]!.click();
    await nextTick();
    expect(events).toEqual(['use-mine', 'use-latest']);

    // rowMissing 时仅保留“用最新的”
    conflictRef.value = {
      rowMissing: true,
      latestVersion: 5,
      latestValue: null,
      latestDisplay: '',
      message: '该记录已被删除',
    };
    await nextTick();
    const missingButtons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[data-conflict-action]')
    );
    expect(missingButtons.map(b => b.dataset.conflictAction)).toEqual(['use-latest']);
  });

  it('reuses the exact same conflict panel and action order inside BaseGridEditorPopover', async () => {
    const host = document.createElement('div');
    const anchor = document.createElement('button');
    anchor.type = 'button';
    host.appendChild(anchor);
    const mountRoot = document.createElement('div');
    host.appendChild(mountRoot);
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const col: BaseGridColumn = {
      id: 'c_tags',
      label: '标签',
      type: 'multi_select',
      width: 160,
      options: [
        { id: 'opt_a', name: '深度', color: 'blue' },
        { id: 'opt_b', name: '评测', color: 'green' },
      ],
    };
    const session: GridEditSession = {
      rowIndex: 0,
      rowId: 'r1',
      columnId: 'c_tags',
      columnType: 'multi_select',
      column: col,
      interactionMode: 'popover',
      expectedVersion: 1,
      initialValue: ['opt_a'],
      draft: '深度',
      draftValue: ['opt_a', 'opt_b'],
      filterQuery: '',
      replaceOnEntry: false,
      submitting: false,
      errorMessage: null,
      conflict: {
        rowMissing: false,
        latestVersion: 2,
        latestValue: ['opt_b'],
        latestDisplay: '评测',
        message: '多选值已被更新',
      },
    };
    const table: BaseGridTableSource = {
      containerId: 'tbl_conflict',
      columnIds: ['c_tags'],
      source: {
        readWindow: async () => ({ start: 0, rows: [], nextCursor: null }),
        count: async () => 0,
        locate: async () => null,
        subscribe: () => () => {},
        writeCell: async () => ({ ok: false, code: 'version_conflict', message: 'conflict' }),
      },
    };
    const events: string[] = [];

    const app = createApp({
      render: () =>
        h(BaseGridEditorPopover, {
          session,
          table,
          anchor,
          onResolveConflictUseLatest: () => events.push('use-latest'),
          onResolveConflictUseMine: () => events.push('use-mine'),
        }),
    });
    provideTestLocalization(app);
    app.mount(mountRoot);
    cleanups.push(() => app.unmount());
    await nextTick();
    await nextTick();

    const panel = document.body.querySelector<HTMLElement>('[data-conflict-panel="true"]')!;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('[data-conflict-latest="true"]')?.textContent?.trim()).toBe('评测');
    const actionButtons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[data-conflict-action]')
    );
    expect(actionButtons.map(b => b.dataset.conflictAction)).toEqual(['use-latest', 'use-mine']);
    actionButtons[0]!.click();
    actionButtons[1]!.click();
    await nextTick();
    expect(events).toEqual(['use-latest', 'use-mine']);
  });
});
