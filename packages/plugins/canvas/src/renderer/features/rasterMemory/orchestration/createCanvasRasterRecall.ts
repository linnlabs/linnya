import { sleep } from '@linnya/foundation';
import type { CanvasCardId } from '@plugin/canvas/shared';
import {
  CANVAS_RASTER_MEMORY_PREDECODE_PIXELS,
  CANVAS_RASTER_MEMORY_READY_WAIT_MS,
  type CanvasRasterMemoryCodec,
  type CanvasRasterMemoryRecord,
  type CanvasRasterMemoryStore,
  type CanvasRememberedRaster,
} from '../definitions/rasterMemory';

/** 读的一半：读出上次的记录、提前解码，并在条件满足时把旧画面给出去。 */
export function createCanvasRasterRecall(options: {
  readonly canvasId: string;
  readonly store: CanvasRasterMemoryStore;
  readonly codec: CanvasRasterMemoryCodec;
  readonly prepareReferences: (documentIds: readonly string[]) => void;
  /** 读盘或解码完成。 */
  readonly changed: () => void;
}) {
  const { canvasId, store, codec } = options;
  let records: Map<CanvasCardId, CanvasRasterMemoryRecord> | null = null,
    closed = false;
  // 已经给出过、或已有正式位图的卡；本次打开不再给旧画面。
  const taken = new Set<CanvasCardId>();
  const decoded = new Map<CanvasCardId, ImageBitmap | 'decoding'>();
  // 已经来要过、还在等解码或等引用确认的卡：画面马上要用，不算没用上。
  const requested = new Set<CanvasCardId>();
  // 记录读完之前就被判定不可见的卡；读完后一并删掉。
  const unseen = new Set<CanvasCardId>();
  const release = (id: CanvasCardId) => {
    const bitmap = decoded.get(id);
    decoded.delete(id);
    if (bitmap && bitmap !== 'decoding') bitmap.close();
  };
  const dismiss = (id: CanvasCardId) => {
    taken.add(id);
    release(id);
  };
  const forget = (id: CanvasCardId) => {
    dismiss(id);
    if (!records) unseen.add(id);
    // 存储不可用时删不掉也无妨：下次打开还会再判一次。
    else if (records.delete(id)) void store.remove(canvasId, [id]).catch(() => undefined);
  };
  const decode = (id: CanvasCardId, record: CanvasRasterMemoryRecord) => {
    decoded.set(id, 'decoding');
    return codec.decode(record.image).then(
      bitmap => {
        // 解码期间正式位图已到，或画布已关：这张旧画面用不上了。
        if (decoded.get(id) !== 'decoding' || closed) {
          bitmap.close();
          return;
        }
        decoded.set(id, bitmap);
        options.changed();
      },
      () => forget(id)
    );
  };
  const loading = store.load(canvasId).then(
    loaded => {
      records = new Map(loaded.map(record => [record.cardId, record]));
      for (const id of unseen) forget(id);
      unseen.clear();
      options.prepareReferences([...new Set(loaded.flatMap(record => record.references))]);
      let budget = CANVAS_RASTER_MEMORY_PREDECODE_PIXELS;
      const decoding: Promise<void>[] = [];
      for (const record of [...loaded].sort((a, b) => b.savedAt - a.savedAt)) {
        budget -= record.pixels;
        if (budget < 0 || closed) break;
        if (!taken.has(record.cardId)) decoding.push(decode(record.cardId, record));
      }
      options.changed();
      return Promise.all(decoding);
    },
    // 存储读不出时当作没有记录：这次从占位开始，之后照常记。
    () => {
      records = new Map();
    }
  );
  return {
    ready: Promise.race([loading.then(() => undefined), sleep(CANVAS_RASTER_MEMORY_READY_WAIT_MS)]),
    /** 读完之前为 null。 */
    records: () => records,
    remembers: (id: CanvasCardId) => !taken.has(id) && (!records || records.has(id)),
    recall(
      id: CanvasCardId,
      base: string,
      authorized: boolean
    ): CanvasRememberedRaster | 'pending' | null {
      if (!records) return 'pending';
      const record = records.get(id);
      if (!record || taken.has(id)) return null;
      if (record.base !== base) {
        forget(id);
        return null;
      }
      const bitmap = decoded.get(id);
      if (!bitmap) void decode(id, record);
      if (!bitmap || bitmap === 'decoding' || !authorized) {
        requested.add(id);
        return 'pending';
      }
      decoded.delete(id);
      taken.add(id);
      return { bitmap, portable: record.portable, scale: record.scale };
    },
    forget,
    dismiss,
    /** 提前解好、却没有卡来要的旧画面不再占内存；之后露出的卡现解。 */
    releaseUnused() {
      for (const id of [...decoded.keys()]) if (!requested.has(id)) release(id);
    },
    close() {
      closed = true;
      for (const id of [...decoded.keys()]) release(id);
    },
  };
}
