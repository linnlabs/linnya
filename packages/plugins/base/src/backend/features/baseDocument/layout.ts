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
  return layout.views.map(v => (v.id === change.id ? { ...v, ...change.patch } : v));
}
