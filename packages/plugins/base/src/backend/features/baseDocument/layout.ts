import type { BaseLayout, ViewChange } from '../../../shared/features/baseDocument/layout';
export {
  layoutSchema,
  viewChangeSchema,
  type BaseLayout,
  type BaseColumn,
  type ViewChange,
} from '../../../shared/features/baseDocument/layout';
export function applyViewChange(layout: BaseLayout, change: ViewChange) {
  if (change.kind === 'add') return [...layout.views, change.view];
  const original = layout.views.find(v => v.id === change.id);
  if (!original) throw new Error('找不到目标视图。');
  // 在同一版布局里复制，保留失效条件的原始字段引用，字段恢复后两个视图均可重新生效。
  if (change.kind === 'duplicate')
    return [...layout.views, { ...original, id: change.newId, name: change.name }];
  if (change.kind === 'remove') return layout.views.filter(v => v.id !== change.id);
  return layout.views.map(view => {
    if (view.id !== change.id) return view;
    const updated = { ...view, ...change.patch };
    // JSON 补丁省略字段时维持原值；显式恢复自动封面须去掉已保存的覆盖项。
    if ('coverColumnId' in change.patch && change.patch.coverColumnId === undefined) {
      if (updated.type !== 'gallery') throw new Error('只有画廊视图使用封面。');
      delete updated.coverColumnId;
    }
    return updated;
  });
}
