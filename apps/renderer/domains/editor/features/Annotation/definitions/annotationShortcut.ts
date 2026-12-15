/**
 * “给当前段写批注”的按键与菜单标注放在一起：菜单曾在 macOS 上标 ⌘⌥M，
 * 实际注册的却是 ⌘⌥A，而 ⌘⌥M 会被系统拿去最小化全部窗口。改按键时两处一起改。
 */
export const ANNOTATION_CREATE_KEYS = ['Mod-Alt-A', 'Ctrl-Alt-M'] as const

export function annotationCreateShortcutLabel(isMac: boolean): string {
  return isMac ? '⌘⌥A' : 'Ctrl+Alt+M'
}
