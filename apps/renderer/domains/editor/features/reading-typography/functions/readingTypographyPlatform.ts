/** 快捷键和提示按平台区分：macOS 用 ⌘，其他平台用 Ctrl。用 userAgent 判断，navigator.platform 已弃用。 */
export function isMacReadingShortcutPlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
}
