// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowQuery } from '@plugin/base/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { ratingsAboveQuery } from '../functions/columnFormat';
import { setupColumnMenuWithHistory } from '../testing/columnMenuHarness';
import BaseGridColumnDialogs from '../ui/BaseGridColumnDialogs.vue';

/**
 * 评分上限调低：先数超过新上限的格，有就停下给提示，由人确认后才写入；没有就直接写。
 * 菜单里调低时转到编辑列对话框确认，与对话框里直接改上限走同一个确认。
 */
const score: BaseGridColumn = {
  id: 'c_score',
  label: '评分',
  type: 'rating',
  width: 120,
  settings: { ratingMax: 10 },
};

function setup(overCount: number, column: BaseGridColumn = score) {
  const counted: BaseRowQuery[] = [];
  const t = setupColumnMenuWithHistory(column, [], {
    count: async query => {
      counted.push(query);
      return overCount;
    },
  });
  disposers.push(t.dispose);
  return { ...t, counted };
}

const disposers: (() => void)[] = [];
afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
});

describe('lowering the rating maximum', () => {
  it('from the menu: asks first when some cells are above the new maximum, then writes on confirm', async () => {
    const t = setup(3);
    await t.menu.triggerSettingCommand(t.commandOf('ratingMax-5'));
    expect(t.counted).toEqual([ratingsAboveQuery('base_menu', 'c_score', 5)]);
    expect(t.harness.applied).toHaveLength(0);
    expect(t.menu.activeDialog.value).toMatchObject({
      focusSection: 'format',
      typeSettings: { ratingMax: 5 },
      ratingCap: { ratingMax: 5, overCount: 3 },
    });

    await t.menu.submitEdit();
    expect(t.harness.applied).toEqual([
      expect.objectContaining({ kind: 'format', columnId: 'c_score', settings: { ratingMax: 5 } }),
    ]);
    // 确认时不再重数：数过的就是这个上限。
    expect(t.counted).toHaveLength(1);
    expect(t.menu.activeDialog.value).toBeNull();
  });

  it('from the menu: writes straight away when no cell is above the new maximum, and raising never counts', async () => {
    const t = setup(0);
    await t.menu.triggerSettingCommand(t.commandOf('ratingMax-5'));
    expect(t.harness.applied).toEqual([expect.objectContaining({ kind: 'format', settings: { ratingMax: 5 } })]);
    expect(t.menu.activeDialog.value).toBeNull();

    const raised = setup(7, { ...score, settings: { ratingMax: 3 } });
    await raised.menu.triggerSettingCommand(raised.commandOf('ratingMax-5'));
    expect(raised.counted).toHaveLength(0);
    expect(raised.harness.applied).toEqual([expect.objectContaining({ settings: { ratingMax: 5 } })]);
  });

  it('in the dialog: counts again when the maximum is changed after the warning', async () => {
    const t = setup(4);
    t.menu.openEditDialog(score);
    t.menu.updateEditDraft({ typeSettings: { ratingMax: 3 } });
    await t.menu.submitEdit();
    expect(t.harness.applied).toHaveLength(0);
    expect(t.menu.activeDialog.value?.ratingCap).toEqual({ ratingMax: 3, overCount: 4 });

    t.menu.updateEditDraft({ typeSettings: { ratingMax: 4 } });
    await t.menu.submitEdit();
    expect(t.counted.map(query => query.filter)).toEqual([
      ratingsAboveQuery('base_menu', 'c_score', 3).filter,
      ratingsAboveQuery('base_menu', 'c_score', 4).filter,
    ]);
    expect(t.harness.applied).toHaveLength(0);

    await t.menu.submitEdit();
    expect(t.harness.applied).toEqual([expect.objectContaining({ kind: 'format', settings: { ratingMax: 4 } })]);
  });

  it('shows how many cells are above the new maximum in the dialog', async () => {
    const t = setup(4);
    t.menu.openEditDialog(score);
    t.menu.updateEditDraft({ typeSettings: { ratingMax: 3 } });
    await t.menu.submitEdit();
    const dialog = t.menu.activeDialog.value;
    if (!dialog) throw new Error('对话框应当还开着');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({ render: () => h(BaseGridColumnDialogs, { dialog }) });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fallback) => fallback });
    disposers.push(() => {
      app.unmount();
      host.remove();
    });
    app.mount(host);
    await nextTick();
    const warning = document.querySelector('[data-rating-cap-warning="true"]');
    expect(warning?.textContent).toContain('有 4 格的评分高于 3');
  });
});
