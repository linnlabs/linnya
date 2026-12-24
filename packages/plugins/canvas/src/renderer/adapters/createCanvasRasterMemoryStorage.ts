import { isRecord } from '@linnya/foundation';
import type { CanvasCardId } from '@plugin/canvas/shared';
import {
  CANVAS_RASTER_MEMORY_CARD_PIXELS,
  CanvasRasterMemoryRecordSchema,
  createCanvasRasterMemory,
  type CanvasRasterMemory,
  type CanvasRasterMemoryCodec,
  type CanvasRasterMemoryRecord,
  type CanvasRasterMemoryStore,
} from '../features/rasterMemory';

const DATABASE = 'linnya.canvas.raster-memory';
const DATABASE_VERSION = 2;
const STORE = 'cards';
const META_STORE = 'meta';

interface RasterMemoryMetaRow {
  readonly canvasId: string;
  readonly cardId: CanvasCardId;
  readonly bytes: number;
  readonly savedAt: number;
}

function metaKey(canvasId: string, cardId: CanvasCardId): string {
  return `${canvasId}\u0000${cardId}`;
}

function isMetaRow(value: unknown): value is RasterMemoryMetaRow {
  if (!isRecord(value)) return false;
  return (
    typeof value.canvasId === 'string' &&
    typeof value.cardId === 'string' &&
    typeof value.bytes === 'number' &&
    Number.isFinite(value.bytes) &&
    typeof value.savedAt === 'number' &&
    Number.isFinite(value.savedAt)
  );
}

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raster_memory_request_failed'));
  });
const committed = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('raster_memory_transaction_aborted'));
  });

function openRasterMemoryDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(STORE)) {
      const store = database.createObjectStore(STORE, { keyPath: ['canvasId', 'cardId'] });
      store.createIndex('canvasId', 'canvasId');
      store.createIndex('savedAt', 'savedAt');
    }
    if (!database.objectStoreNames.contains(META_STORE)) {
      const meta = database.createObjectStore(META_STORE, { keyPath: ['canvasId', 'cardId'] });
      meta.createIndex('savedAt', 'savedAt');
    }
  };
  return settled(request);
}

async function backfillMetaFromCards(
  database: IDBDatabase,
  index: Map<string, RasterMemoryMetaRow>
): Promise<number> {
  const cardCount = await settled(database.transaction(STORE).objectStore(STORE).count());
  if (!cardCount) return 0;
  let bytes = 0;
  const tx = database.transaction([STORE, META_STORE], 'readwrite');
  const cardStore = tx.objectStore(STORE);
  const metaStore = tx.objectStore(META_STORE);
  const cursor = cardStore.openCursor();
  cursor.onsuccess = () => {
    const current = cursor.result;
    if (!current) return;
    const parsed = CanvasRasterMemoryRecordSchema.safeParse(current.value);
    if (parsed.success) {
      const meta: RasterMemoryMetaRow = {
        canvasId: parsed.data.canvasId,
        cardId: parsed.data.cardId,
        bytes: parsed.data.bytes,
        savedAt: parsed.data.savedAt,
      };
      metaStore.put(meta);
      index.set(metaKey(meta.canvasId, meta.cardId), meta);
      bytes += meta.bytes;
    } else {
      current.delete();
    }
    current.continue();
  };
  await committed(tx);
  return bytes;
}

async function hydrateMetaIndex(database: IDBDatabase): Promise<{
  readonly index: Map<string, RasterMemoryMetaRow>;
  readonly bytes: number;
}> {
  const rows: readonly unknown[] = await settled(
    database.transaction(META_STORE).objectStore(META_STORE).getAll()
  );
  const index = new Map<string, RasterMemoryMetaRow>();
  let bytes = 0;
  for (const row of rows) {
    if (!isMetaRow(row)) continue;
    index.set(metaKey(row.canvasId, row.cardId), row);
    bytes += row.bytes;
  }
  // 从 v1 升级首次运行且 meta 尚空时，一次性从 cards 补建轻量元数据索引。
  if (!index.size) bytes += await backfillMetaFromCards(database, index);
  return { index, bytes };
}

/**
 * 卡面记录放在本机 IndexedDB：它属于这台机器上的浏览状态（和视口记忆一样），不进工作区、不同步。
 * 整个库可以随时删掉，下次打开画布会重新记。
 * 元数据索引单独存放（meta 表），prune 只读轻量字节统计，不反序列化全部 PNG 字节。
 */
export function createCanvasRasterMemoryStore(): CanvasRasterMemoryStore {
  let opening: Promise<IDBDatabase> | null = null;
  let metaIndex: Map<string, RasterMemoryMetaRow> | null = null;
  let totalBytes = 0;
  const open = () => (opening ??= openRasterMemoryDatabase());
  const trackMeta = (row: RasterMemoryMetaRow) => {
    if (!metaIndex) return;
    const key = metaKey(row.canvasId, row.cardId);
    const previous = metaIndex.get(key);
    if (previous) totalBytes -= previous.bytes;
    metaIndex.set(key, row);
    totalBytes += row.bytes;
  };
  const untrackMeta = (canvasId: string, cardId: CanvasCardId) => {
    if (!metaIndex) return;
    const key = metaKey(canvasId, cardId);
    const previous = metaIndex.get(key);
    if (!previous) return;
    metaIndex.delete(key);
    totalBytes -= previous.bytes;
  };
  const ensureMeta = async (database: IDBDatabase) => {
    if (metaIndex) return metaIndex;
    const loaded = await hydrateMetaIndex(database);
    metaIndex = loaded.index;
    totalBytes = loaded.bytes;
    return metaIndex;
  };
  return {
    async load(canvasId) {
      const database = await open();
      const rows: readonly unknown[] = await settled(
        database.transaction(STORE).objectStore(STORE).index('canvasId').getAll(canvasId)
      );
      return rows.flatMap(row => {
        const parsed = CanvasRasterMemoryRecordSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      });
    },
    async save(record: CanvasRasterMemoryRecord) {
      const database = await open();
      const meta: RasterMemoryMetaRow = {
        canvasId: record.canvasId,
        cardId: record.cardId,
        bytes: record.bytes,
        savedAt: record.savedAt,
      };
      const transaction = database.transaction([STORE, META_STORE], 'readwrite');
      transaction.objectStore(STORE).put(record);
      transaction.objectStore(META_STORE).put(meta);
      await committed(transaction);
      trackMeta(meta);
    },
    async remove(canvasId: string, cardIds: readonly CanvasCardId[]) {
      if (!cardIds.length) return;
      const database = await open();
      const transaction = database.transaction([STORE, META_STORE], 'readwrite');
      const cardStore = transaction.objectStore(STORE);
      const metaStore = transaction.objectStore(META_STORE);
      for (const cardId of cardIds) {
        cardStore.delete([canvasId, cardId]);
        metaStore.delete([canvasId, cardId]);
      }
      await committed(transaction);
      for (const cardId of cardIds) untrackMeta(canvasId, cardId);
    },
    async prune(maxBytes: number) {
      const database = await open();
      const index = await ensureMeta(database);
      if (totalBytes <= maxBytes) return;
      const ordered = [...index.values()].sort((a, b) => b.savedAt - a.savedAt);
      let keptBytes = 0;
      const evict: RasterMemoryMetaRow[] = [];
      for (const row of ordered) {
        keptBytes += row.bytes;
        if (keptBytes > maxBytes) evict.push(row);
      }
      if (!evict.length) return;
      const transaction = database.transaction([STORE, META_STORE], 'readwrite');
      const cardStore = transaction.objectStore(STORE);
      const metaStore = transaction.objectStore(META_STORE);
      for (const row of evict) {
        cardStore.delete([row.canvasId, row.cardId]);
        metaStore.delete([row.canvasId, row.cardId]);
      }
      await committed(transaction);
      for (const row of evict) untrackMeta(row.canvasId, row.cardId);
    },
  };
}

/** 卡面用无损 PNG 保存：重新打开后与正式出的图逐像素接近，直接替换时看不出变化。 */
export function createCanvasRasterMemoryCodec(): CanvasRasterMemoryCodec {
  return {
    capture(tiles) {
      const placed = tiles.map(tile => ({
        bitmap: tile.bitmap,
        x: Math.round(tile.x * tile.scale),
        y: Math.round(tile.y * tile.scale),
      }));
      const width = Math.max(0, ...placed.map(tile => tile.x + tile.bitmap.width)),
        height = Math.max(0, ...placed.map(tile => tile.y + tile.bitmap.height));
      if (!width || !height || width * height > CANVAS_RASTER_MEMORY_CARD_PIXELS) return null;
      const canvas = new OffscreenCanvas(width, height),
        context = canvas.getContext('2d');
      if (!context) return null;
      for (const tile of placed) context.drawImage(tile.bitmap, tile.x, tile.y);
      return {
        pixels: width * height,
        encode: async () => (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer(),
      };
    },
    // 从 PNG 解出的位图，像素在页面进程里，显卡进程重启后照样能用，所以提前解好的旧画面不必作废。
    // 直接从画布取的位图（正文出图的结果）像素在显卡进程里，换成那种做法就要在图形上下文丢失时重解。
    decode: image => createImageBitmap(new Blob([image], { type: 'image/png' })),
  };
}

/** 一张画布在本机存储上的卡面记忆；一创建就开始读盘。 */
export function openCanvasRasterMemory(
  canvasId: string,
  prepareReferences: (documentIds: readonly string[]) => void
): CanvasRasterMemory {
  return createCanvasRasterMemory({
    canvasId,
    store: createCanvasRasterMemoryStore(),
    codec: createCanvasRasterMemoryCodec(),
    prepareReferences,
  });
}
