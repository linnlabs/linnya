/**
 * 批注快捷键的按键与展示标签集中在这一处，防止提示与监听分叉或冲突：
 * - 给当前段写批注（正文 ProseMirror 聚焦时）：macOS 用 ⌘⌥A（Meta+Alt+KeyA，避开系统 ⌘⌥M 最小化窗口），
 *   Windows 用 Ctrl+Alt+M（同时兼容 Mod-Alt-A）。
 * - 在批注新建/编辑框内调用 AI 并保存（焦点在批注 textarea，且阻止冒泡）：
 *   macOS 用 ⌃⌥A（Control+Option+KeyA），Windows 用 Ctrl+Alt+A。
 *   macOS 上 Option+A 会产生字符 `å`，必须优先按物理键 `event.code === 'KeyA'` 判断。
 */
export const ANNOTATION_CREATE_KEYS = ['Mod-Alt-A', 'Ctrl-Alt-M'] as const;

export function annotationCreateShortcutLabel(isMac: boolean): string {
  return isMac ? '⌘⌥A' : 'Ctrl+Alt+M';
}

export function annotationAiShortcutLabel(isMac: boolean): string {
  return isMac ? '⌃⌥A' : 'Ctrl+Alt+A';
}

export function isAnnotationAiShortcut(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) {
    return false;
  }
  if (event.code) {
    return event.code === 'KeyA';
  }
  return event.key.toLowerCase() === 'a';
}
