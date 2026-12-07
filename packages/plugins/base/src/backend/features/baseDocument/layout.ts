import type { BaseLayout, ViewChange } from '../../../shared/features/baseDocument/layout';
export {
  layoutSchema,
  viewChangeSchema,
  type BaseLayout,
  type BaseColumn,
  type ViewChange,
} from '../../../shared/features/baseDocument/layout';
export function applyViewChange(layout: BaseLayout, change: ViewChange) {
  if (change.kind === 'reorder') {
    const available = new Map(layout.views.map(v => [v.id, v]));
    if (change.ids.length !== available.size) throw new Error('请按新顺序提供当前所有视图。');
    return change.ids.map(id => {
      const view = available.get(id);
      if (!view) throw new Error('视图列表包含重复或失效的视图。');
      available.delete(id);
      return view;
    });
  }
  if (change.kind === 'add') return [...layout.views, change.view];
  const original = layout.views.find(v => v.id === change.id);
  if (!original) throw new Error('找不到目标视图。');
  // 在同一版布局里复制，保留失效条件的原始字段引用，字段恢复后两个视图均可重新生效。
  if (change.kind === 'duplicate')
    return [...layout.views, { ...original, id: change.newId, name: change.name }];
  if (change.kind === 'remove') return layout.views.filter(v => v.id !== change.id);
  return layout.views.map(view => {
    if (view.id !== change.id) return view;
    const updated: BaseLayout['views'][number] = { ...view, ...change.patch };
    if (change.patch.visibleColumns) {
      const incoming = change.patch.visibleColumns;
      const remembered = new Set(view.columnSlots?.map(c => c.columnId));
      const old = [
        ...(view.columnSlots ?? []),
        ...view.visibleColumns.filter(c => !remembered.has(c.columnId)),
      ];
      // 隐藏列保留旧槽位，活动列按用户提交的顺序填入其余槽位。
      const active = new Set(incoming.map(c => c.columnId));
      let index = 0;
      if (old.some(slot => !active.has(slot.columnId)))
        updated.columnSlots = [
          ...old.map(slot => (active.has(slot.columnId) ? incoming[index++] : slot)),
          ...incoming.slice(index),
        ];
      else delete updated.columnSlots;
    }
    if (
      change.patch.group !== undefined &&
      (view.group?.columnId !== updated.group?.columnId ||
        view.group?.dateUnit !== updated.group?.dateUnit)
    )
      delete updated.collapsedGroupKeys;
    // JSON 补丁省略字段时维持原值；显式恢复自动封面须去掉已保存的覆盖项。
    if ('coverColumnId' in change.patch && change.patch.coverColumnId === undefined) {
      if (updated.type !== 'gallery') throw new Error('只有画廊视图使用封面。');
      delete updated.coverColumnId;
    }
    return updated;
  });
}
