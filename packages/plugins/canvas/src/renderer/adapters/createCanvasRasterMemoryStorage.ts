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
const STORE = 'cards';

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

/**
 * 卡面记录放在本机 IndexedDB：它属于这台机器上的浏览状态（和视口记忆一样），不进工作区、不同步。
 * 整个库可以随时删掉，下次打开画布会重新记。
 */
export function createCanvasRasterMemoryStore(): CanvasRasterMemoryStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (opening) return opening;
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: ['canvasId', 'cardId'] });
      store.createIndex('canvasId', 'canvasId');
      store.createIndex('savedAt', 'savedAt');
    };
    opening = settled(request);
    return opening;
  };
  return {
    async load(canvasId) {
      const database = await open();
      const rows: readonly unknown[] = await settled(
        database.transaction(STORE).objectStore(STORE).index('canvasId').getAll(canvasId)
      );
      // 库是本机缓存，格式对不上的行直接不用，等新的写入覆盖。
      return rows.flatMap(row => {
        const parsed = CanvasRasterMemoryRecordSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      });
    },
    async save(record: CanvasRasterMemoryRecord) {
      const transaction = (await open()).transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(record);
      await committed(transaction);
    },
    async remove(canvasId: string, cardIds: readonly CanvasCardId[]) {
      const transaction = (await open()).transaction(STORE, 'readwrite');
      for (const cardId of cardIds) transaction.objectStore(STORE).delete([canvasId, cardId]);
      await committed(transaction);
    },
    async prune(maxBytes: number) {
      const transaction = (await open()).transaction(STORE, 'readwrite');
      const cursor = transaction.objectStore(STORE).index('savedAt').openCursor(null, 'prev');
      let bytes = 0;
      // 从最新的往回累计，超出上限后的（更旧的）全部删除。
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        const parsed = CanvasRasterMemoryRecordSchema.safeParse(current.value);
        bytes += parsed.success ? parsed.data.bytes : 0;
        if (!parsed.success || bytes > maxBytes) current.delete();
        current.continue();
      };
      await committed(transaction);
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
