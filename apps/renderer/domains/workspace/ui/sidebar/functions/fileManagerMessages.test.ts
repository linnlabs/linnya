import { describe, expect, it } from 'vitest';
import { WORKSPACE_MESSAGE_CATALOG, WORKSPACE_MESSAGE_FALLBACKS } from '../../../definitions/workspaceMessageCatalog';
import { resolveShowInFolderMessageKey } from './fileManagerMessages';

describe('resolveShowInFolderMessageKey', () => {
  it('resolves Finder labels on macOS in zh-CN and en-US', () => {
    const contextKey = resolveShowInFolderMessageKey('context', 'mac');
    const unsupportedKey = resolveShowInFolderMessageKey('unsupported', 'mac');
    const failedKey = resolveShowInFolderMessageKey('failed', 'mac');

    expect(WORKSPACE_MESSAGE_FALLBACKS[contextKey]).toBe('在 Finder 中显示');
    expect(WORKSPACE_MESSAGE_FALLBACKS[unsupportedKey]).toBe('当前环境不支持在 Finder 中显示');
    expect(WORKSPACE_MESSAGE_FALLBACKS[failedKey]).toBe('在 Finder 中显示失败');

    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][contextKey]).toBe('Show in Finder');
    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][unsupportedKey]).toBe('Show in Finder is not supported in this environment');
    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][failedKey]).toBe('Failed to show in Finder');
  });

  it('resolves File Explorer labels on Windows in zh-CN and en-US', () => {
    const contextKey = resolveShowInFolderMessageKey('context', 'windows');
    const unsupportedKey = resolveShowInFolderMessageKey('unsupported', 'windows');
    const failedKey = resolveShowInFolderMessageKey('failed', 'windows');

    expect(WORKSPACE_MESSAGE_FALLBACKS[contextKey]).toBe('在文件资源管理器中显示');
    expect(WORKSPACE_MESSAGE_FALLBACKS[unsupportedKey]).toBe('当前环境不支持在文件资源管理器中显示');
    expect(WORKSPACE_MESSAGE_FALLBACKS[failedKey]).toBe('在文件资源管理器中显示失败');

    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][contextKey]).toBe('Show in File Explorer');
    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][unsupportedKey]).toBe('Show in File Explorer is not supported in this environment');
    expect(WORKSPACE_MESSAGE_CATALOG.catalogs['en-US'][failedKey]).toBe('Failed to show in File Explorer');
  });
});
