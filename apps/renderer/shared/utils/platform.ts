/**
 * 渲染端统一的操作系统平台判断。
 *
 * 中文说明：
 * - 统一使用 `navigator.userAgent` 判断（`navigator.platform` 已弃用），渲染端业务与外壳共用此处实现；
 * - 提供显式传入 `userAgent` 的纯函数，便于单测和按业务策略包装。
 */

export type RendererFileManagerPlatform = 'mac' | 'windows';

const MAC_USER_AGENT_PATTERN = /Mac|iPhone|iPad|iPod/u;
const WINDOWS_USER_AGENT_PATTERN = /Windows/u;

function readCurrentUserAgent(): string {
  return typeof navigator === 'undefined' ? '' : (navigator.userAgent || '');
}

/** 根据给定的 userAgent 判断是否为 Apple / macOS 平台。 */
export function isMacUserAgent(userAgent: string): boolean {
  return MAC_USER_AGENT_PATTERN.test(userAgent);
}

/** 当前渲染端是否运行在 Apple / macOS 平台。 */
export function isMacPlatform(): boolean {
  return isMacUserAgent(readCurrentUserAgent());
}

/** 根据给定的 userAgent 判断是否为 Windows 平台。 */
export function isWindowsUserAgent(userAgent: string): boolean {
  return WINDOWS_USER_AGENT_PATTERN.test(userAgent);
}

/** 当前渲染端是否运行在 Windows 平台。 */
export function isWindowsPlatform(): boolean {
  return isWindowsUserAgent(readCurrentUserAgent());
}

/**
 * 解析系统文件管理器平台：Windows 上为“文件资源管理器 / File Explorer”，
 * 其余（含 macOS 与测试默认环境）按 macOS 的“Finder”。
 * 规则与多维表格插件 `fileManagerPlatform` 保持一致。
 */
export function resolveFileManagerPlatform(userAgent: string = readCurrentUserAgent()): RendererFileManagerPlatform {
  return isWindowsUserAgent(userAgent) ? 'windows' : 'mac';
}
