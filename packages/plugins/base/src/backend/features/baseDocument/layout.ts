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
  if (!layout.views.some(v => v.id === change.id)) throw new Error('找不到目标视图。');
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
