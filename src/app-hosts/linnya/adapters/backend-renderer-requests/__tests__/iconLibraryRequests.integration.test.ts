import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as contract from '@app/schemas/icon-library-requests';
import { CONVERSATION_IMAGE_MAX_BYTES } from '@app/schemas/conversation/attachment-ref';
import { ASSET_IMAGE_MAX_PIXELS } from 'src/domains/assets/definitions/imageAssetPolicy';
import { createSqliteIconLibrary, getIconLibrarySchemaProviders, type IconLibrary } from 'src/domains/icon-library';
import { withIconLibraryChangePublishing } from '../../../application/user-customizations/functions/withIconLibraryChangePublishing';
import { createBackendRendererRequestRegistry } from '..';
import { registerIconLibraryRequests } from '../orchestration/registerIconLibraryRequests';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const singleSvg = (fill: string) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="${fill}"/></svg>`,
  'utf8',
);

function setup(options: { readonly publish?: () => void } = {}) {
  const db = new Database(':memory:');
  databases.push(db);
  db.pragma('foreign_keys = ON');
  for (const statement of getIconLibrarySchemaProviders().flatMap(provider => provider.getSchema())) {
    db.exec(statement);
  }
  let time = 1_000;
  let sequence = 0;
  const raw = createSqliteIconLibrary(db, {
    maxBitmapBytes: CONVERSATION_IMAGE_MAX_BYTES,
    maxBitmapPixels: ASSET_IMAGE_MAX_PIXELS,
    now: () => time,
    newId: () => `icon-${++sequence}`,
  });
  const service: IconLibrary = options.publish
    ? withIconLibraryChangePublishing(raw, options.publish)
    : raw;
  const registry = createBackendRendererRequestRegistry();
  registerIconLibraryRequests(service, registry);
  return {
    db,
    service,
    registry,
    setTime(value: number) { time = value; },
  };
}

async function invoke<T>(
  registry: ReturnType<typeof createBackendRendererRequestRegistry>,
  channel: string,
  schema: { parse(value: unknown): T },
  request: unknown = {},
): Promise<T> {
  return schema.parse(await registry.invoke(channel, [request]));
}

describe('icon-library request handlers', () => {
  it('lists, imports, reads by id with data URLs, renames, removes and keeps removed content readable', async () => {
    const { registry } = setup();
    expect(await invoke(registry, contract.ICON_LIBRARY_LIST_CHANNEL, contract.IconLibraryListResultSchema))
      .toEqual({ items: [] });

    const bytes = singleSvg('#111111');
    const imported = await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: '  Logo  ',
      bytes,
    });
    expect(imported).toMatchObject({
      status: 'ok',
      item: { id: 'icon-1', name: 'Logo', mediaType: 'image/svg+xml', tintable: true, createdAt: 1_000, removedAt: null },
    });
    if (imported.status !== 'ok') throw new Error('import should succeed');
    const id = imported.item.id;

    const listed = await invoke(registry, contract.ICON_LIBRARY_LIST_CHANNEL, contract.IconLibraryListResultSchema);
    expect(listed.items).toEqual([imported.item]);

    const read = await invoke(registry, contract.ICON_LIBRARY_READ_CHANNEL, contract.IconLibraryReadResultSchema, {
      ids: [id, 'missing'],
    });
    expect(read.missing).toEqual(['missing']);
    expect(read.items).toHaveLength(1);
    expect(read.items[0]).toMatchObject({ id, media_type: 'image/svg+xml', tintable: true });
    expect(read.items[0]?.data_url).toMatch(/^data:image\/svg\+xml;base64,/u);
    const base64 = read.items[0]?.data_url.split(',')[1] ?? '';
    expect(Buffer.from(base64, 'base64').equals(bytes)).toBe(true);

    const renamed = await invoke(registry, contract.ICON_LIBRARY_RENAME_CHANNEL, contract.IconLibraryItemResultSchema, {
      id, name: '新名称',
    });
    expect(renamed).toMatchObject({ status: 'ok', item: { id, name: '新名称' } });

    const removed = await invoke(registry, contract.ICON_LIBRARY_REMOVE_CHANNEL, contract.IconLibraryItemResultSchema, { id });
    expect(removed).toMatchObject({ status: 'ok', item: { id, removedAt: 1_000 } });
    expect(await invoke(registry, contract.ICON_LIBRARY_LIST_CHANNEL, contract.IconLibraryListResultSchema))
      .toEqual({ items: [] });
    const removedRead = await invoke(registry, contract.ICON_LIBRARY_READ_CHANNEL, contract.IconLibraryReadResultSchema, {
      ids: [id],
    });
    expect(removedRead.missing).toEqual([]);
    expect(removedRead.items[0]).toMatchObject({ id, media_type: 'image/svg+xml', tintable: true });
    expect(Buffer.from(removedRead.items[0]?.data_url.split(',')[1] ?? '', 'base64').equals(bytes)).toBe(true);

    expect(await invoke(registry, contract.ICON_LIBRARY_RENAME_CHANNEL, contract.IconLibraryItemResultSchema, {
      id: 'missing', name: 'Nope',
    })).toEqual({ status: 'failed', code: 'not_found' });
    expect(await invoke(registry, contract.ICON_LIBRARY_REMOVE_CHANNEL, contract.IconLibraryItemResultSchema, {
      id: 'missing',
    })).toEqual({ status: 'failed', code: 'not_found' });

    expect(await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Text', bytes: new Uint8Array(Buffer.from('not an image', 'utf8')),
    })).toEqual({ status: 'failed', code: 'unsupported_format' });
    expect(await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Broken', bytes: new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect', 'utf8')),
    })).toEqual({ status: 'failed', code: 'unreadable' });
  });

  it('restores a removed item on duplicate content and publishes only actual changes', async () => {
    const publish = vi.fn();
    const { registry, db, setTime } = setup({ publish });
    const bytes = singleSvg('#222222');
    const imported = await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Same',
      bytes,
    });
    if (imported.status !== 'ok') throw new Error('import should succeed');
    const id = imported.item.id;
    expect(publish).toHaveBeenCalledTimes(1);

    await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Ignored Name',
      bytes,
    });
    expect(publish).toHaveBeenCalledTimes(1);

    await invoke(registry, contract.ICON_LIBRARY_RENAME_CHANNEL, contract.IconLibraryItemResultSchema, {
      id, name: 'Same',
    });
    expect(publish).toHaveBeenCalledTimes(1);
    await invoke(registry, contract.ICON_LIBRARY_RENAME_CHANNEL, contract.IconLibraryItemResultSchema, {
      id, name: 'Renamed',
    });
    expect(publish).toHaveBeenCalledTimes(2);

    await invoke(registry, contract.ICON_LIBRARY_REMOVE_CHANNEL, contract.IconLibraryItemResultSchema, { id });
    expect(publish).toHaveBeenCalledTimes(3);
    await invoke(registry, contract.ICON_LIBRARY_REMOVE_CHANNEL, contract.IconLibraryItemResultSchema, { id });
    expect(publish).toHaveBeenCalledTimes(3);

    setTime(2_000);
    const restored = await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Restored',
      bytes,
    });
    expect(restored).toMatchObject({ status: 'ok', item: { id, name: 'Restored', removedAt: null, createdAt: 1_000 } });
    expect(publish).toHaveBeenCalledTimes(4);
    expect(db.prepare('SELECT COUNT(*) AS count FROM icon_library_items').get()).toEqual({ count: 1 });

    await invoke(registry, contract.ICON_LIBRARY_IMPORT_CHANNEL, contract.IconLibraryItemResultSchema, {
      name: 'Bad', bytes: new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')),
    });
    expect(publish).toHaveBeenCalledTimes(4);
  });
});
