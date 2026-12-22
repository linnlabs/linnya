import { describe, expect, it, vi } from 'vitest';
import type { IconLibraryItem } from '@app/schemas/icon-library';
import type { IconLibraryItemResult, IconLibraryReadResult } from '@app/schemas/icon-library-requests';
import { ICON_LIBRARY_MESSAGE_FALLBACKS } from '../definitions/iconLibraryMessageCatalog';
import type { IconLibraryMessageResolver } from '../definitions/iconLibraryMessages';
import { createIconLibraryContentLoader } from './iconLibraryContentCache';
import {
  useIconLibraryCollection,
  type IconLibraryCollectionClientPort,
} from './useIconLibraryCollection';

const message: IconLibraryMessageResolver = (key, params) => {
  let template: string = ICON_LIBRARY_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function makeItem(id: string, name: string, tintable = true): IconLibraryItem {
  return {
    id,
    name,
    mediaType: tintable ? 'image/svg+xml' : 'image/png',
    tintable,
    createdAt: 1000,
    removedAt: null,
  };
}

describe('useIconLibraryCollection', () => {
  it('批量导入多个文件时允许部分失败，保留成功项并逐个指出失败文件名与原因', async () => {
    const stored: IconLibraryItem[] = [];
    const importIcon = vi.fn(async (request: { readonly name: string; readonly bytes: Uint8Array }): Promise<IconLibraryItemResult> => {
      if (request.name === 'ok-svg') {
        const item = makeItem('icon-1', 'ok-svg', true);
        stored.unshift(item);
        return { status: 'ok', item };
      }
      if (request.name === 'huge') {
        return { status: 'failed', code: 'too_large', limitBytes: 256 * 1024 };
      }
      if (request.name === 'giant-png') {
        return { status: 'failed', code: 'too_many_pixels', limitPixels: 40_000_000 };
      }
      if (request.name === 'notes') {
        return { status: 'failed', code: 'unsupported_format' };
      }
      return { status: 'failed', code: 'unreadable' };
    });

    const client: IconLibraryCollectionClientPort = {
      list: vi.fn(async () => [...stored]),
      importIcon,
      rename: vi.fn(),
      remove: vi.fn(),
      onChanged: vi.fn(() => () => {}),
    };

    const collection = useIconLibraryCollection({
      client,
      message,
      formatBytes,
      getLocale: () => 'zh-CN',
      onContentChanged: vi.fn(),
    });

    const outcome = await collection.importFiles([
      { name: 'ok-svg.svg', readBytes: async () => new Uint8Array([1, 2]) },
      { name: 'huge.svg', readBytes: async () => new Uint8Array([3]) },
      { name: 'giant-png.png', readBytes: async () => new Uint8Array([4]) },
      { name: 'notes.txt', readBytes: async () => new Uint8Array([5]) },
      { name: 'broken.svg', readBytes: async () => new Uint8Array([6]) },
    ]);

    expect(outcome.imported.map(item => item.id)).toEqual(['icon-1']);
    expect(collection.items.value.map(item => item.id)).toEqual(['icon-1']);
    expect(outcome.failures).toHaveLength(4);
    expect(collection.errorMessage.value).toContain('huge.svg');
    expect(collection.errorMessage.value).toContain('256 KB');
    expect(collection.errorMessage.value).toContain('giant-png.png');
    expect(collection.errorMessage.value).toContain('4000 万像素');
    expect(collection.errorMessage.value).toContain('notes.txt');
    expect(collection.errorMessage.value).toContain('格式不支持');
    expect(collection.errorMessage.value).toContain('broken.svg');
    expect(collection.errorMessage.value).toContain('无法读取');

    // 接着给图标改一个空名字：看到的是这次的问题，不是刚才的导入失败。
    expect(await collection.renameIcon('icon-1', '  ')).toBe(false);
    expect(collection.errorMessage.value).not.toBe('');
    expect(collection.errorMessage.value).not.toContain('huge.svg');
  });

  it('移除图标后不再出现在我的图标列表，但仍在使用的头像仍可读回并显示内容', async () => {
    const icon = makeItem('icon-used', '印章', true);
    let listed: IconLibraryItem[] = [icon];

    const client: IconLibraryCollectionClientPort = {
      list: vi.fn(async () => listed),
      importIcon: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(async ({ id }) => {
        listed = listed.filter(item => item.id !== id);
        return { status: 'ok' as const, item: { ...icon, removedAt: 2000 } };
      }),
      onChanged: vi.fn(() => () => {}),
    };

    const contentLoader = createIconLibraryContentLoader(async (ids): Promise<IconLibraryReadResult> => ({
      items: ids.includes('icon-used')
        ? [{
            id: 'icon-used',
            media_type: 'image/svg+xml',
            tintable: true,
            data_url: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          }]
        : [],
      missing: [],
    }));

    const collection = useIconLibraryCollection({
      client,
      message,
      formatBytes,
      onContentChanged: () => contentLoader.invalidate(),
    });

    await collection.refresh();
    expect(collection.items.value.map(item => item.id)).toEqual(['icon-used']);

    const removed = await collection.removeIcon('icon-used');
    expect(removed).toBe(true);
    expect(collection.items.value).toEqual([]);

    // 即使缓存刷新，仍在引用 icon-used 的头像仍能经 icon-library:read 照常显示。
    contentLoader.invalidate();
    const content = await contentLoader.read('icon-used');
    expect(content).toEqual({
      id: 'icon-used',
      media_type: 'image/svg+xml',
      tintable: true,
      data_url: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    });
  });
});
