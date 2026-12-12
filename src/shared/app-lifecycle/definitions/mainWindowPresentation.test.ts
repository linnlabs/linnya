import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAIN_WINDOW_THEME_PREFERENCE,
  MAIN_WINDOW_ROLE_ARGUMENT,
  MAIN_WINDOW_THEME_BACKGROUNDS,
  isMainWindowThemePreference,
  normalizeMainWindowThemePreference,
  resolveMainWindowBackgroundColor,
  resolveMainWindowTheme,
} from './mainWindowPresentation';

function readCssTokenValue(source: string, tokenName: string): string {
  const escaped = tokenName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*:\\s*([^;]+);`, 'u'));
  if (!match?.[1]) {
    throw new Error(`未在样式文件中找到 token：${tokenName}`);
  }
  return match[1].trim();
}

function readThemeDefaultBgToken(semanticCss: string, theme: string): string {
  const match = semanticCss.match(
    new RegExp(`\\[data-linnya-ui-theme='${theme}'\\]\\s*\\{([\\s\\S]*?)\\}`, 'u'),
  );
  if (!match?.[1]) {
    throw new Error(`未在 semantic.css 中找到主题区块：${theme}`);
  }
  const value = readCssTokenValue(match[1], '--color-bg-default');
  const varMatch = value.match(/^var\((--[a-z0-9-]+)\)$/u);
  return varMatch?.[1] ?? value;
}

describe('mainWindowPresentation', () => {
  it('校验并规范化持久化的主题偏好', () => {
    expect(isMainWindowThemePreference('light')).toBe(true);
    expect(isMainWindowThemePreference('dark')).toBe(true);
    expect(isMainWindowThemePreference('moon-blue')).toBe(true);
    expect(isMainWindowThemePreference('system')).toBe(true);
    expect(isMainWindowThemePreference('green')).toBe(false);
    expect(isMainWindowThemePreference(null)).toBe(false);
    expect(normalizeMainWindowThemePreference('legacy')).toBe(DEFAULT_MAIN_WINDOW_THEME_PREFERENCE);
    expect(normalizeMainWindowThemePreference(undefined)).toBe(DEFAULT_MAIN_WINDOW_THEME_PREFERENCE);
  });

  it('按偏好与系统外观解析最终主题与原生窗口底色', () => {
    expect(resolveMainWindowTheme('light', true)).toBe('light');
    expect(resolveMainWindowTheme('dark', false)).toBe('dark');
    expect(resolveMainWindowTheme('moon-blue', true)).toBe('moon-blue');
    expect(resolveMainWindowTheme('system', false)).toBe('light');
    expect(resolveMainWindowTheme('system', true)).toBe('dark');

    expect(resolveMainWindowBackgroundColor('light', true)).toBe('#ffffff');
    expect(resolveMainWindowBackgroundColor('dark', false)).toBe('#161717');
    expect(resolveMainWindowBackgroundColor('moon-blue', true)).toBe('#f9fbfd');
    expect(resolveMainWindowBackgroundColor('system', false)).toBe('#ffffff');
    expect(resolveMainWindowBackgroundColor('system', true)).toBe('#161717');
  });

  it('主窗口底色常量与 Renderer UI 语义色表及 index.html 内联防闪脚本保持一致', () => {
    const repoRoot = process.cwd();
    const foundationCss = readFileSync(
      path.join(repoRoot, 'packages/renderer-ui/src/styles/tokens/foundation.css'),
      'utf8',
    );
    const semanticCss = readFileSync(
      path.join(repoRoot, 'packages/renderer-ui/src/styles/tokens/semantic.css'),
      'utf8',
    );
    const indexHtml = readFileSync(path.join(repoRoot, 'index.html'), 'utf8');

    for (const theme of ['light', 'dark', 'moon-blue'] as const) {
      const tokenRef = readThemeDefaultBgToken(semanticCss, theme);
      const resolvedHex = tokenRef.startsWith('--')
        ? readCssTokenValue(foundationCss, tokenRef)
        : tokenRef;
      expect(MAIN_WINDOW_THEME_BACKGROUNDS[theme]).toBe(resolvedHex.toLowerCase());
      expect(indexHtml).toContain(MAIN_WINDOW_THEME_BACKGROUNDS[theme]);
    }
    expect(MAIN_WINDOW_ROLE_ARGUMENT).toBe('--linnya-window-role=main');
  });
});
