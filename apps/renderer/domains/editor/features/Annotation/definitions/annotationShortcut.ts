/**
 * 批注快捷键的按键与展示标签集中在这一处，防止提示与监听分叉或冲突：
 * - 给当前段写批注（正文 ProseMirror 聚焦时）：macOS 用 ⌘⌥A（Meta+Alt+KeyA，避开系统 ⌘⌥M 最小化窗口），
 *   Windows 用 Ctrl+Alt+M（同时兼容 Mod-Alt-A）。
 */
export const ANNOTATION_CREATE_KEYS = ['Mod-Alt-A', 'Ctrl-Alt-M'] as const;

export function annotationCreateShortcutLabel(isMac: boolean): string {
  return isMac ? '⌘⌥A' : 'Ctrl+Alt+M';
}
