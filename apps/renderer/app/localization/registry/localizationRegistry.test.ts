import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLocalizationRegistryForTest,
  registerMessageCatalogs,
  resolveRegisteredMessage,
  unregisterMessageCatalogOwner,
} from './localizationRegistry';

describe('localizationRegistry', () => {
  beforeEach(() => {
    clearLocalizationRegistryForTest();
  });

  it('registers and resolves messages by locale', () => {
    registerMessageCatalogs({
      owner: 'settings',
      catalogs: {
        'zh-CN': {
          'settings.title': '设置',
        },
        'en-US': {
          'settings.title': 'Settings',
        },
      },
    });

    expect(resolveRegisteredMessage('zh-CN', 'settings.title')).toBe('设置');
    expect(resolveRegisteredMessage('en-US', 'settings.title')).toBe('Settings');
  });

  it('removes messages when owner is unregistered', () => {
    registerMessageCatalogs({
      owner: 'settings',
      catalogs: {
        'zh-CN': {
          'settings.title': '设置',
        },
      },
    });

    unregisterMessageCatalogOwner('settings');

    expect(resolveRegisteredMessage('zh-CN', 'settings.title')).toBeNull();
  });

  it('rejects duplicate keys across owners for the same locale', () => {
    registerMessageCatalogs({
      owner: 'settings',
      catalogs: {
        'zh-CN': {
          'settings.title': '设置',
        },
      },
    });

    expect(() => registerMessageCatalogs({
      owner: 'workspace',
      catalogs: {
        'zh-CN': {
          'settings.title': '工作区设置',
        },
      },
    })).toThrow('message key 冲突');
  });

  it('旧版插件停用时不注销，再启用交来同一份文案时照常可用', () => {
    const catalog = {
      owner: 'canvas',
      catalogs: { 'zh-CN': { 'canvas.title': '画布' } },
    };
    registerMessageCatalogs(catalog);
    registerMessageCatalogs(catalog);

    expect(resolveRegisteredMessage('zh-CN', 'canvas.title')).toBe('画布');

    unregisterMessageCatalogOwner('canvas');
    expect(resolveRegisteredMessage('zh-CN', 'canvas.title')).toBeNull();
    registerMessageCatalogs(catalog);
    expect(resolveRegisteredMessage('zh-CN', 'canvas.title')).toBe('画布');
  });

  it('rejects duplicate owner registration without overwriting existing messages', () => {
    registerMessageCatalogs({
      owner: 'slides.panel',
      catalogs: {
        'zh-CN': {
          'slides.panel.title': '演示文稿',
        },
        'en-US': {
          'slides.panel.title': 'Slides',
        },
      },
    });

    expect(() => registerMessageCatalogs({
      owner: 'slides.panel',
      catalogs: {
        'zh-CN': {
          'slides.panel.other': '其他',
        },
      },
    })).toThrow('owner 重复注册: slides.panel');

    expect(resolveRegisteredMessage('zh-CN', 'slides.panel.title')).toBe('演示文稿');
    expect(resolveRegisteredMessage('en-US', 'slides.panel.title')).toBe('Slides');
    expect(resolveRegisteredMessage('zh-CN', 'slides.panel.other')).toBeNull();
  });

  it('allows re-registering an owner after unregistering it first', () => {
    registerMessageCatalogs({
      owner: 'slides.panel',
      catalogs: {
        'en-US': {
          'slides.panel.title': 'Old title',
        },
      },
    });

    unregisterMessageCatalogOwner('slides.panel');
    registerMessageCatalogs({
      owner: 'slides.panel',
      catalogs: {
        'en-US': {
          'slides.panel.title': 'New title',
        },
      },
    });

    expect(resolveRegisteredMessage('en-US', 'slides.panel.title')).toBe('New title');
  });
});
