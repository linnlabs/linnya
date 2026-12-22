import type Database from 'better-sqlite3';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { ICON_LIBRARY_SVG_MAX_BYTES } from '..';
import { okItem, setupIconLibrary } from './iconLibraryFixture';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setup(options?: Parameters<typeof setupIconLibrary>[0]) {
  const fixture = setupIconLibrary(options);
  databases.push(fixture.db);
  return fixture;
}

function svg(markup: string): Uint8Array {
  return Buffer.from(markup, 'utf8');
}

async function createPng(
  width: number,
  height: number,
  fill: (x: number, y: number) => readonly [number, number, number, number?],
): Promise<Uint8Array> {
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue, alpha = 255] = fill(x, y);
      const index = (y * width + x) * 4;
      raw[index] = red;
      raw[index + 1] = green;
      raw[index + 2] = blue;
      raw[index + 3] = alpha;
    }
  }
  return new Uint8Array(await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer());
}

async function readPng(bytes: Uint8Array) {
  const { data, info } = await sharp(Buffer.from(bytes)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    pixel(x: number, y: number): readonly number[] {
      const index = (y * info.width + x) * 4;
      return [data[index]!, data[index + 1]!, data[index + 2]!, data[index + 3]!];
    },
  };
}

function contentOf(service: ReturnType<typeof setup>['service'], id: string) {
  const content = service.readContent(id);
  if (content.status !== 'ok') throw new Error(`expected content, got ${content.code}`);
  return content;
}

describe('图标库导入与渲染规则', () => {
  it('单色 SVG（currentColor、同色填充加描边、带半透明）判为可着色', async () => {
    const { service } = setup();
    const markers = [
      svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M2 2h20v20H2z"/></svg>'),
      svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" fill="#2563eb" stroke="#2563eb" stroke-width="2"/></svg>'),
      svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#2563eb" fill-opacity="0.5"/></svg>'),
    ];
    for (const [index, bytes] of markers.entries()) {
      const item = okItem(await service.import({ name: `Tint ${index}`, bytes }));
      expect(item.tintable, `marker ${index}`).toBe(true);
      expect(item.mediaType).toBe('image/svg+xml');
    }
  });

  it('两种颜色、渐变判为不可着色', async () => {
    const { service } = setup();
    const twoColors = svg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10">'
      + '<rect width="10" height="10" fill="#ff0000"/>'
      + '<rect x="10" width="10" height="10" fill="#0000ff"/>'
      + '</svg>',
    );
    const gradient = svg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">'
      + '<defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>'
      + '<rect width="10" height="10" fill="url(#g)"/>'
      + '</svg>',
    );
    expect(okItem(await service.import({ name: 'Two Colors', bytes: twoColors })).tintable).toBe(false);
    expect(okItem(await service.import({ name: 'Gradient', bytes: gradient })).tintable).toBe(false);
  });

  it('坏的 SVG、空白 SVG 与伪装成 PNG 的文本被拒', async () => {
    const { service } = setup();
    expect(await service.import({ name: 'Broken', bytes: svg('<svg xmlns="http://www.w3.org/2000/svg"><rect') }))
      .toEqual({ status: 'failed', code: 'unreadable' });
    expect(await service.import({
      name: 'Blank',
      bytes: svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'),
    })).toEqual({ status: 'failed', code: 'unreadable' });
    expect(await service.import({ name: 'Text', bytes: Buffer.from('not an image') }))
      .toEqual({ status: 'failed', code: 'unsupported_format' });
    const fakePng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('not actually png'),
    ]);
    expect(await service.import({ name: 'Fake PNG', bytes: fakePng }))
      .toEqual({ status: 'failed', code: 'unreadable' });
    expect(service.list()).toEqual([]);
  });

  it('带 script 的 SVG 能存且字节原样保留', async () => {
    const { service } = setup();
    const original = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n'
      + '  <script>alert("x")</script>\n'
      + '  <rect width="24" height="24" fill="#111111"/>\n'
      + '</svg>\n',
      'utf8',
    );
    const item = okItem(await service.import({ name: 'Script Icon', bytes: original }));
    expect(item.mediaType).toBe('image/svg+xml');
    const content = contentOf(service, item.id);
    expect(content.mediaType).toBe('image/svg+xml');
    expect(Buffer.from(content.bytes).equals(original)).toBe(true);
  });

  it('竖图裁成居中的正方形且不超过 256，保留透明且不放大', async () => {
    const { service } = setup();
    const tall = await createPng(300, 600, (_x, y) => {
      if (y < 150) return [255, 0, 0];
      if (y < 450) return [0, 255, 0];
      return [0, 0, 255];
    });
    const cropped = okItem(await service.import({ name: 'Tall', bytes: tall }));
    expect(cropped.mediaType).toBe('image/png');
    expect(cropped.tintable).toBe(false);
    const croppedPixels = await readPng(contentOf(service, cropped.id).bytes);
    expect(croppedPixels.width).toBe(256);
    expect(croppedPixels.height).toBe(256);
    expect(croppedPixels.pixel(128, 128)).toEqual([0, 255, 0, 255]);

    const transparent = await createPng(40, 80, (x, y) => (
      x >= 10 && x < 30 && y >= 30 && y < 50 ? [255, 0, 0, 255] : [0, 0, 0, 0]
    ));
    const transparentItem = okItem(await service.import({ name: 'Transparent', bytes: transparent }));
    const transparentPixels = await readPng(contentOf(service, transparentItem.id).bytes);
    expect(transparentPixels.width).toBe(40);
    expect(transparentPixels.height).toBe(40);
    expect(transparentPixels.pixel(0, 0)[3]).toBe(0);
    expect(transparentPixels.pixel(20, 20)).toEqual([255, 0, 0, 255]);
  });

  it('带方向信息的 JPEG 按 EXIF 摆正后再裁切，WebP 也转存 PNG', async () => {
    const { service } = setup();
    const raw = Buffer.alloc(200 * 100 * 3);
    for (let y = 0; y < 100; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        const index = (y * 200 + x) * 3;
        if (x < 100) {
          raw[index] = 255;
          raw[index + 1] = 0;
          raw[index + 2] = 0;
        } else {
          raw[index] = 0;
          raw[index + 1] = 0;
          raw[index + 2] = 255;
        }
      }
    }
    const jpeg = await sharp(raw, { raw: { width: 200, height: 100, channels: 3 } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const oriented = okItem(await service.import({ name: 'Oriented', bytes: jpeg }));
    const pixels = await readPng(contentOf(service, oriented.id).bytes);
    expect(pixels.width).toBe(100);
    expect(pixels.height).toBe(100);
    expect(pixels.pixel(75, 25)).toEqual([254, 0, 0, 255]);
    expect(pixels.pixel(25, 75)).toEqual([0, 0, 254, 255]);

    const webp = await sharp(raw, { raw: { width: 200, height: 100, channels: 3 } }).webp().toBuffer();
    const webpItem = okItem(await service.import({ name: 'WebP', bytes: webp }));
    expect(webpItem.mediaType).toBe('image/png');
    const webpPixels = await readPng(contentOf(service, webpItem.id).bytes);
    expect(webpPixels.width).toBe(100);
    expect(webpPixels.height).toBe(100);
  });
});

describe('图标库去重、移除与改名', () => {
  it('重复导入同样内容返回已有条目，不新增行', async () => {
    const { service, db, setTime } = setup();
    const bytes = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>');
    const first = okItem(await service.import({ name: 'First', bytes }));
    setTime(2_000);
    const second = okItem(await service.import({ name: 'Second', bytes }));
    expect(second).toEqual(first);
    expect(service.list()).toEqual([first]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM icon_library_items').get()).toEqual({ count: 1 });
  });

  it('移除后列表没有、读取和内容仍在；重新导入恢复原条目并使用新名字', async () => {
    const { service, db, setTime } = setup();
    const bytes = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>');
    const created = okItem(await service.import({ name: 'Original', bytes }));
    setTime(2_000);
    const removed = okItem(service.remove({ id: created.id }));
    expect(removed.removedAt).toBe(2_000);
    expect(service.list()).toEqual([]);
    const stillReadable = service.read(created.id);
    if (stillReadable.status !== 'ok') throw new Error('移除后仍应可读');
    expect(stillReadable.item).toEqual(removed);
    const content = contentOf(service, created.id);
    expect(content.mediaType).toBe('image/svg+xml');
    expect(Buffer.from(content.bytes).equals(Buffer.from(bytes))).toBe(true);

    expect(service.read('missing')).toEqual({ status: 'failed', code: 'not_found' });
    expect(service.readContent('missing')).toEqual({ status: 'failed', code: 'not_found' });
    expect(service.remove({ id: 'missing' })).toEqual({ status: 'failed', code: 'not_found' });

    setTime(3_000);
    const restored = okItem(await service.import({ name: '  Restored  ', bytes }));
    expect(restored.id).toBe(created.id);
    expect(restored.name).toBe('Restored');
    expect(restored.removedAt).toBeNull();
    expect(restored.createdAt).toBe(created.createdAt);
    expect(service.list()).toEqual([restored]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM icon_library_items').get()).toEqual({ count: 1 });
  });

  it('列表最新在前，改名去掉首尾空白', async () => {
    const { service, setTime } = setup();
    setTime(1_000);
    const first = okItem(await service.import({
      name: '  First  ',
      bytes: svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#111111"/></svg>'),
    }));
    setTime(2_000);
    const second = okItem(await service.import({
      name: 'Second',
      bytes: svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#222222"/></svg>'),
    }));
    expect(first.name).toBe('First');
    expect(service.list().map(item => item.id)).toEqual([second.id, first.id]);

    const renamed = okItem(service.rename({ id: first.id, name: '  Renamed  ' }));
    expect(renamed.name).toBe('Renamed');
    expect(renamed.id).toBe(first.id);
    expect(renamed.createdAt).toBe(first.createdAt);
    expect(service.read(first.id)).toEqual({ status: 'ok', item: renamed });
    expect(service.rename({ id: 'missing', name: 'Nope' })).toEqual({ status: 'failed', code: 'not_found' });
    expect(() => service.rename({ id: first.id, name: '  ' })).toThrow();
  });

  it('超限返回对应上限，字节与像素两种原因分开', async () => {
    const { service } = setup();
    const hugeSvg = Buffer.concat([
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">'),
      Buffer.alloc(ICON_LIBRARY_SVG_MAX_BYTES, 0x20),
      Buffer.from('</svg>'),
    ]);
    expect(await service.import({ name: 'Huge SVG', bytes: hugeSvg }))
      .toEqual({ status: 'failed', code: 'too_large', limitBytes: ICON_LIBRARY_SVG_MAX_BYTES });

    const { service: byteLimited } = setup({ maxBitmapBytes: 64 });
    const png = await createPng(20, 20, () => [255, 0, 0]);
    expect(png.byteLength).toBeGreaterThan(64);
    expect(await byteLimited.import({ name: 'Huge Bitmap', bytes: png }))
      .toEqual({ status: 'failed', code: 'too_large', limitBytes: 64 });

    const { service: pixelLimited } = setup({ maxBitmapBytes: 1024, maxBitmapPixels: 100 });
    expect(png.byteLength).toBeLessThanOrEqual(1024);
    expect(await pixelLimited.import({ name: 'Too Many Pixels', bytes: png }))
      .toEqual({ status: 'failed', code: 'too_many_pixels', limitPixels: 100 });
  });

  it('损坏的库内数据显式抛错', async () => {
    const { service, db } = setup();
    const bytes = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>');
    const created = okItem(await service.import({ name: 'Corruptible', bytes }));
    db.prepare('UPDATE icon_library_items SET media_type = ? WHERE id = ?').run('image/gif', created.id);
    expect(() => service.read(created.id)).toThrow();
    expect(() => service.list()).toThrow();

    const second = setup();
    const secondItem = okItem(await second.service.import({ name: 'Tampered', bytes }));
    second.db.prepare('UPDATE icon_library_items SET content = ? WHERE id = ?')
      .run(Buffer.from('tampered'), secondItem.id);
    expect(() => second.service.readContent(secondItem.id)).toThrow();
  });
});
