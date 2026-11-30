import { createTimer } from '@linnya/renderer-ui';
import type { CanvasCardId } from '@plugin/canvas/shared';
import {
  CANVAS_RASTER_MEMORY_BYTES,
  CANVAS_RASTER_MEMORY_WRITE_BATCH,
  CANVAS_RASTER_MEMORY_WRITE_DELAY_MS,
  type CanvasRasterMemoryCodec,
  type CanvasRasterMemoryPorts,
  type CanvasRasterMemoryRecord,
  type CanvasRasterMemoryStamp,
  type CanvasRasterMemoryStore,
} from '../definitions/rasterMemory';

/** 写的一半：正式位图装入并停顿后，把整卡画面读回、编码、写盘。 */
export function createCanvasRasterCapture(options: {
  readonly canvasId: string;
  readonly store: CanvasRasterMemoryStore;
  readonly codec: CanvasRasterMemoryCodec;
  /** 已读出的记录，由读的一半持有；读完之前为 null。 */
  readonly records: () => Map<CanvasCardId, CanvasRasterMemoryRecord> | null;
  readonly forget: (id: CanvasCardId) => void;
  readonly readPorts: () => CanvasRasterMemoryPorts | null;
  /** 一轮待写的都处理完了。 */
  readonly idle: () => void;
}) {
  const { canvasId, store, codec } = options;
  const dirty = new Map<CanvasCardId, CanvasRasterMemoryStamp>();
  const timer = createTimer();
  /** 同步读回一批待记的卡面；编码和写盘在后台完成。 */
  const write = (limit: number) => {
    const ports = options.readPorts(),
      records = options.records();
    if (!ports || !records) return;
    const saves: Promise<void>[] = [];
    for (const [id, stamp] of [...dirty].slice(0, limit)) {
      dirty.delete(id);
      const existing = records.get(id);
      if (existing?.portable === stamp.portable && existing.scale === stamp.scale) continue;
      const raster = ports.readSettled(id);
      // 卡只露出一部分或已被更新的图替换：这次不记，下次整卡出图时再记。
      if (!raster || raster.key !== stamp.key) continue;
      const captured = codec.capture(raster.tiles);
      if (!captured) {
        options.forget(id);
        continue;
      }
      saves.push(
        captured.encode().then(image => {
          const record: CanvasRasterMemoryRecord = {
            canvasId,
            cardId: id,
            base: stamp.base,
            portable: stamp.portable,
            scale: stamp.scale,
            references: [...stamp.references],
            pixels: captured.pixels,
            bytes: image.byteLength,
            savedAt: Date.now(),
            image,
          };
          records.set(id, record);
          return store.save(record);
        })
      );
    }
    // 存储不可用或已满时，只是下次打开从占位开始，不影响画布。
    if (saves.length)
      void Promise.all(saves)
        .then(() => store.prune(CANVAS_RASTER_MEMORY_BYTES))
        .catch(() => undefined);
  };
  const schedule = (delay: number) => {
    timer.start(() => {
      // 记录还没读完时无从比对新旧，等下一轮。
      if (!options.records()) {
        schedule(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
        return;
      }
      write(CANVAS_RASTER_MEMORY_WRITE_BATCH);
      if (dirty.size) schedule(0);
      else options.idle();
    }, delay);
  };
  return {
    note(id: CanvasCardId, stamp: CanvasRasterMemoryStamp) {
      dirty.set(id, stamp);
      schedule(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
    },
    /** 关闭画布前：趁内核还在，把还没写的全部读回来。 */
    flush() {
      timer.cancel();
      write(Infinity);
      dirty.clear();
    },
  };
}
