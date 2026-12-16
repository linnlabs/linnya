import { expect, it } from 'vitest';
import {
  canvasCardMenuActions,
  canvasContextMenuActions,
  canvasSelectionArrangeActions,
} from '../canvasMenuActions';

it('分区删除菜单明确说明保留内含卡片，普通卡片仍显示删除', () => {
  const deleteText = (items: readonly { readonly value?: string | number | boolean | null; readonly text?: string }[]) =>
    items.find(item => item.value === 'delete')?.text;

  expect(deleteText(canvasCardMenuActions(false, 'none'))).toBe('删除');
  expect(deleteText(canvasCardMenuActions(false, 'only-sections'))).toBe(
    '删除分区（保留内含卡片）'
  );
  expect(deleteText(canvasCardMenuActions(false, 'includes-section'))).toBe(
    '删除（保留分区内卡片）'
  );

  expect(
    deleteText(
      canvasContextMenuActions({
        selectionCount: 1,
        edge: false,
        readonly: false,
        sectionDeleteMode: 'only-sections',
      })
    )
  ).toBe('删除分区（保留内含卡片）');
  expect(
    deleteText(
      canvasContextMenuActions({
        selectionCount: 2,
        edge: false,
        readonly: false,
        sectionDeleteMode: 'includes-section',
      })
    )
  ).toBe('删除（保留分区内卡片）');
});

it('对齐与分布只在浮条的下拉里出现一次，右键菜单仍保留；不足三张时分布置灰并写一次原因', () => {
  const texts = (items: readonly { readonly text?: string }[]) => items.map(item => item.text);
  expect(texts(canvasCardMenuActions(false))).not.toContain('对齐');
  expect(texts(canvasCardMenuActions(false))).not.toContain('分布');
  const context = canvasContextMenuActions({ selectionCount: 3, edge: false, readonly: false });
  expect(texts(context)).toEqual(expect.arrayContaining(['对齐', '分布']));

  const values = (items: ReturnType<typeof canvasSelectionArrangeActions>) =>
    items
      .filter(item => item.value !== undefined)
      .map(item => [item.value, Boolean(item.disabled)]);
  const two = canvasSelectionArrangeActions(2);
  expect(values(two)).toEqual([
    ['left', false],
    ['center-x', false],
    ['right', false],
    ['top', false],
    ['center-y', false],
    ['bottom', false],
    ['grid', false],
    ['distribute-x', true],
    ['distribute-y', true],
  ]);
  expect(two.filter(item => item.isGroup).map(item => item.label)).toEqual([
    '选中 3 张以上才能等距分布',
  ]);
  const three = canvasSelectionArrangeActions(3);
  expect(three.some(item => item.isGroup || item.disabled)).toBe(false);
});
