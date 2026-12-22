import { describe, expect, it, vi } from 'vitest';
import type { IconLibraryReadItem } from '@app/schemas/icon-library-requests';
import { createIconLibraryContentLoader } from './iconLibraryContentCache';

function makeItem(id: string, tintable = false): IconLibraryReadItem {
  return {
    id,
    media_type: tintable ? 'image/svg+xml' : 'image/png',
    tintable,
    data_url: tintable
      ? 'data:image/svg+xml;base64,PHN2Zy8+'
      : 'data:image/png;base64,iVBORw0KGgo=',
  };
}

describe('iconLibraryContentCache', () => {
  it('同一帧内的读取请求合并为一次批量调用，并按编号永久缓存', async () => {
    const readBatch = vi.fn(async (ids: readonly string[]) => ({
      items: ids.filter(id => id !== 'missing-id').map(id => makeItem(id, id === 'icon-a')),
      missing: ids.filter(id => id === 'missing-id'),
    }));
    const loader = createIconLibraryContentLoader(readBatch);

    const [a1, a2, b, missing] = await Promise.all([
      loader.read('icon-a'),
      loader.read('icon-a'),
      loader.read('icon-b'),
      loader.read('missing-id'),
    ]);

    expect(readBatch).toHaveBeenCalledTimes(1);
    expect(readBatch).toHaveBeenCalledWith(['icon-a', 'icon-b', 'missing-id']);
    expect(a1).toEqual(makeItem('icon-a', true));
    expect(a2).toEqual(a1);
    expect(b).toEqual(makeItem('icon-b', false));
    expect(missing).toBeNull();
    expect(loader.getCached('icon-a')).toEqual(a1);
    expect(loader.getCached('missing-id')).toBeNull();

    // 已命中的缓存与已确认缺失的条目不再发 IPC。
    expect(await loader.read('icon-a')).toEqual(a1);
    expect(await loader.read('missing-id')).toBeNull();
    expect(readBatch).toHaveBeenCalledTimes(1);
  });

  it('超过单次 50 条上限时自动分批读取', async () => {
    const readBatch = vi.fn(async (ids: readonly string[]) => ({
      items: ids.map(id => makeItem(id)),
      missing: [],
    }));
    const loader = createIconLibraryContentLoader(readBatch);

    const ids = Array.from({ length: 65 }, (_, index) => `icon-${index + 1}`);
    const results = await Promise.all(ids.map(id => loader.read(id)));

    expect(readBatch).toHaveBeenCalledTimes(2);
    expect(readBatch.mock.calls[0]?.[0]).toHaveLength(50);
    expect(readBatch.mock.calls[1]?.[0]).toHaveLength(15);
    expect(results.every(item => item !== null)).toBe(true);
  });

  it('传输异常不写入缺失缓存，后续读取可以重试成功', async () => {
    let shouldFail = true;
    const readBatch = vi.fn(async (ids: readonly string[]) => {
      if (shouldFail) throw new Error('ipc failed');
      return { items: ids.map(id => makeItem(id)), missing: [] };
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const loader = createIconLibraryContentLoader(readBatch);

      expect(await loader.read('icon-retry')).toBeNull();
      expect(loader.getCached('icon-retry')).toBeUndefined();

      shouldFail = false;
      expect(await loader.read('icon-retry')).toEqual(makeItem('icon-retry'));
      expect(readBatch).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
