import { expect, it } from 'vitest';
import type { listProjectImages, readProjectImageThumbnail } from '../projectReadRuntime.ts';

export function defineProjectImagesContract(name: string, arrange: () => Promise<{
  list: typeof listProjectImages;
  thumbnail: typeof readProjectImageThumbnail;
  releaseDocumentImage(): void;
}>) {
  it(`${name} · 跨文档和项目归属翻页，按原名搜索，释放归属后旧预览失效`, async () => {
    const port = await arrange();
    const page = port.list('p', { limit: 2 });
    expect(page.items.map(item => [item.assetId, item.originalName])).toEqual([['a', 'Scan_100%.png'], ['b', null]]);
    expect(page.nextAfterAssetId).toBe('b');
    const last = port.list('p', { afterAssetId: page.nextAfterAssetId ?? '', limit: 2 });
    expect(last.items.map(item => item.assetId)).toEqual(['c']);
    expect(last.nextAfterAssetId).toBeNull();
    const search = port.list('p', { search: 'sCaN_100%', limit: 1 });
    expect(search.items).toEqual([{
      assetId: 'a', originalName: 'Scan_100%.png', width: 512, height: 128, thumbnail: { projectId: 'p', assetId: 'a' },
    }]);
    expect(search.nextAfterAssetId).toBeNull();
    expect(port.list('q').items.map(item => item.assetId)).toEqual(['other']);
    expect(() => port.list('unknown')).toThrow();
    expect(() => port.list('p', { limit: 0 })).toThrow();
    expect(await port.thumbnail({ projectId: 'q', assetId: 'a' })).toBeNull();
    const reference = search.items[0].thumbnail;
    expect(await port.thumbnail(reference)).toMatch(/^data:image\/png;base64,/);
    port.releaseDocumentImage();
    expect(port.list('p').items.map(item => item.assetId)).toEqual(['b', 'c']);
    expect(await port.thumbnail(reference)).toBeNull();
  });
}
