import { isModalOverlayOpen } from '@linnya/renderer-ui';
import { isEditableEventTarget } from './isEditableEventTarget';

export interface TableShortcutActions {
  openFind(): void;
  undo(): unknown;
  redo(): unknown;
}

/**
 * 查找、撤销和重做的按键，表格、看板、画廊与表格页面共用。
 * 焦点在输入框里时撤销、重做留给输入框自己；查找在任何位置都打开表格查找。
 * 大图、弹窗盖在表格上时焦点可能还留在格子里：这时一律不响应，免得撤销到看不见的数据。
 */
export function handleTableShortcut(event: KeyboardEvent, actions: TableShortcutActions): void {
  if (event.defaultPrevented || isModalOverlayOpen()) return;
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return;
  const key = event.key.toLowerCase();
  if (!event.shiftKey && key === 'f') {
    event.preventDefault();
    actions.openFind();
    return;
  }
  if (isEditableEventTarget(event.target)) return;
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) actions.redo();
    else actions.undo();
    return;
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'y') {
    event.preventDefault();
    actions.redo();
  }
}
