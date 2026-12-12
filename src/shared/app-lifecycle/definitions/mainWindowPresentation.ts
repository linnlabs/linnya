/**
 * 主窗口首帧呈现、主题预生效与页面恢复合同。
 *
 * 约定：
 * - Main 与 Renderer 共用同一组主题偏好枚举、首帧背景色常量与 IPC 通道名；
 * - 背景色精确对齐 packages/renderer-ui 的 --color-bg-default（light=#ffffff、dark=#161717、moon-blue=#f9fbfd），
 *   确保 BrowserWindow 原生底色、index.html 首帧内联底色与挂载后主题样式零色差；
 * - MAIN_WINDOW_ROLE_ARGUMENT 作为标准 BrowserWindow additionalArguments 标识主窗口身份。
 */

export const MAIN_WINDOW_ROLE_ARGUMENT = '--linnya-window-role=main';
export const WINDOW_LOCALE_SYNC_CHANNEL = 'window-locale:sync';
export const WINDOW_THEME_SYNC_CHANNEL = 'window-theme:sync';
export const WINDOW_FIRST_PAINT_READY_CHANNEL = 'window-first-paint-ready';
export const WINDOW_RENDERER_RECOVERED_CHANNEL = 'window-renderer-recovered';

export const MAIN_WINDOW_RESOLVED_THEMES = ['light', 'dark', 'moon-blue'] as const;
export type MainWindowResolvedTheme = (typeof MAIN_WINDOW_RESOLVED_THEMES)[number];

export const MAIN_WINDOW_THEME_PREFERENCES = [...MAIN_WINDOW_RESOLVED_THEMES, 'system'] as const;
export type MainWindowThemePreference = (typeof MAIN_WINDOW_THEME_PREFERENCES)[number];

export const DEFAULT_MAIN_WINDOW_THEME_PREFERENCE: MainWindowThemePreference = 'light';

export const MAIN_WINDOW_THEME_BACKGROUNDS: Readonly<Record<MainWindowResolvedTheme, string>> = Object.freeze({
  light: '#ffffff',
  dark: '#161717',
  'moon-blue': '#f9fbfd',
});

export function isMainWindowThemePreference(value: unknown): value is MainWindowThemePreference {
  return typeof value === 'string' && MAIN_WINDOW_THEME_PREFERENCES.some(candidate => candidate === value);
}

export function normalizeMainWindowThemePreference(value: unknown): MainWindowThemePreference {
  return isMainWindowThemePreference(value) ? value : DEFAULT_MAIN_WINDOW_THEME_PREFERENCE;
}

/** 跟随系统仅在浅色与深色之间切换；月白蓝是用户显式选择的主题。 */
export function resolveMainWindowTheme(
  preference: MainWindowThemePreference,
  systemPrefersDark: boolean,
): MainWindowResolvedTheme {
  if (preference !== 'system') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

export function resolveMainWindowBackgroundColor(
  preference: MainWindowThemePreference,
  systemPrefersDark: boolean,
): string {
  return MAIN_WINDOW_THEME_BACKGROUNDS[resolveMainWindowTheme(preference, systemPrefersDark)];
}
