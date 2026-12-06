import type { CanvasShortcut } from '../definitions/canvasKeyboard';
import { canvasModifiedKeys, canvasPlainKeys } from '../definitions/canvasKeyboardBindings';
function isOtherControl(event: KeyboardEvent): boolean {
  return (
    event.key !== 'Escape' &&
    event.target instanceof HTMLElement &&
    Boolean(event.target.closest('input, textarea, select, button, [role="combobox"]'))
  );
}
function modified(event: KeyboardEvent): CanvasShortcut | null {
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  return canvasModifiedKeys[key] ?? null;
}
function ordinary(event: KeyboardEvent, treeMode: boolean): CanvasShortcut | null {
  if (treeMode && event.key === 'Tab' && !event.shiftKey) return 'tree-child';
  if (treeMode && event.key === 'Enter') return 'tree-sibling';
  if (event.key === 'Tab') return 'navigate';
  return canvasPlainKeys[event.key] ?? null;
}
export function readCanvasShortcut(
  event: KeyboardEvent,
  editing: boolean,
  treeMode = false
): CanvasShortcut | null {
  if (event.isComposing || isOtherControl(event)) return null;
  if (event.key === 'Escape') return 'escape';
  // 编辑中 ⌘/Ctrl+Enter 与 Escape 一样结束编辑并保存；单独的 Enter 仍是正文里的换行。
  if (editing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) return 'escape';
  if (editing) return null;
  return event.metaKey || event.ctrlKey ? modified(event) : ordinary(event, treeMode);
}
/** 由页面而不是画布表面处理的快捷键：搜索、加入对话和快捷键速查。 */
export type CanvasPageShortcut = 'search' | 'converse' | 'shortcuts';
function isTextEntry(event: KeyboardEvent): boolean {
  return (
    event.target instanceof HTMLElement &&
    Boolean(event.target.closest('input, textarea, select, [contenteditable], [role="combobox"]'))
  );
}
export function readCanvasPageShortcut(
  event: KeyboardEvent,
  editing: boolean
): CanvasPageShortcut | null {
  if (event.isComposing) return null;
  if (event.metaKey || event.ctrlKey) {
    const key = event.key.toLowerCase();
    return key === 'f' ? 'search' : key === 'k' ? 'converse' : null;
  }
  // “?”在多数键盘上要按 Shift 才打得出，所以只看字符；写字时和焦点在输入框里时它就是正文。
  // 焦点在工具栏按钮上仍然可以打开，按钮不吃这个字符。
  if (event.key === '?' && !event.altKey && !editing && !isTextEntry(event)) return 'shortcuts';
  return null;
}
