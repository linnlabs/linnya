import { expect, it } from 'vitest';
import { canvasCardMenuActions, canvasContextMenuActions } from '../canvasMenuActions';

it('分区删除菜单明确说明保留内含卡片，普通卡片仍显示删除', () => {
  const deleteText = (items: readonly { readonly value?: string; readonly text?: string }[]) =>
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
