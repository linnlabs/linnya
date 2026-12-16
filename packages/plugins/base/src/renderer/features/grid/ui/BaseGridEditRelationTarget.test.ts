// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { setupColumnMenuWithHistory } from '../testing/columnMenuHarness';
import BaseGridEditColumnDialog from './BaseGridEditColumnDialog.vue';

/** 退场中的下拉表面会被设为 inert，点它不会选中任何项。 */
function isInteractive(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.inert) return false;
  }
  return true;
}

/** 打开触发器，在挂到 body 的下拉里点名字对应的一项。 */
async function pick(trigger: HTMLButtonElement, label: string): Promise<void> {
  trigger.click();
  const option = await vi.waitFor(() => {
    const found = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find(
      item => isInteractive(item) && item.textContent?.trim() === label
    );
    if (!found) throw new Error(`下拉里没有“${label}”`);
    return found;
  });
  option.click();
  await nextTick();
}

function saveButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]');
  if (!button) throw new Error('没有保存按钮');
  return button;
}

const reference: BaseGridColumn = { id: 'c_ref', label: '参考', type: 'text', width: 160, tagId: 'tag_1' };

/** 列头菜单的编辑列对话框，与网格同一份控制器；选表器的表来自 harness 给的本项目表。 */
function mountEditDialog() {
  const t = setupColumnMenuWithHistory(reference, [], undefined, [{ id: 'tbl_tasks', name: '任务表' }]);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => {
      const dialog = t.menu.activeDialog.value;
      return dialog
        ? h(BaseGridEditColumnDialog, {
            dialog,
            allColumns: [],
            onSelectTargetType: t.menu.selectChangeTypeTarget,
            onSelectRelationTarget: t.menu.selectRelationTarget,
            onSubmit: (allowSimilar: boolean) => void t.menu.submitEdit(allowSimilar),
            onClose: t.menu.closeDialog,
          })
        : null;
    },
  });
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
  app.mount(host);
  t.menu.openEditDialog(reference);
  return {
    t,
    dispose() {
      app.unmount();
      host.remove();
      t.dispose();
    },
  };
}

// 下拉打开时会把高亮项滚到可见，jsdom 不实现滚动。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('edit column dialog: changing a column to relation', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it.each([
    { label: '任务表', expected: { targetTableId: 'tbl_tasks' } },
    { label: '项目内的文档和记录', expected: { anyTarget: true } },
  ])('asks for the target before saving and sends “$label” with the confirmation', async ({ label, expected }) => {
    const { t, dispose } = mountEditDialog();
    cleanups.push(dispose);
    await nextTick();
    expect(document.querySelector('[data-edit-col-target="true"]')).toBeNull();

    const typeTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="列类型"]');
    if (!typeTrigger) throw new Error('没有列类型选择框');
    await pick(typeTrigger, '关联');

    const targetField = await vi.waitFor(() => {
      const field = document.querySelector<HTMLElement>('[data-edit-col-target="true"]');
      if (!field) throw new Error('选表器没有出现');
      return field;
    });
    // 预览已到、表也读到了，没选目标仍不能保存。
    await vi.waitFor(() => expect(t.menu.activeDialog.value?.preview?.type).toBe('relation'));
    await vi.waitFor(() => expect(t.menu.activeDialog.value?.relationChoice?.tables).toHaveLength(1));
    await nextTick();
    expect(saveButton().disabled).toBe(true);

    const targetTrigger = targetField.querySelector<HTMLButtonElement>('button');
    if (!targetTrigger) throw new Error('选表器没有触发按钮');
    await pick(targetTrigger, label);
    await vi.waitFor(() => expect(saveButton().disabled).toBe(false));

    saveButton().click();
    await vi.waitFor(() => expect(t.harness.applied).toHaveLength(1));
    const [request] = t.harness.applied;
    expect(request).toMatchObject({ kind: 'confirm', columnId: 'c_ref', type: 'relation', ...expected });
    expect(request).not.toHaveProperty(expected.anyTarget ? 'targetTableId' : 'anyTarget');
    await vi.waitFor(() => expect(t.menu.activeDialog.value).toBeNull());
  });
});
