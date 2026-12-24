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
  const inFlightSaves: Promise<void>[] = [];
  let needsPrune = false;
  const runPrune = () => {
    if (!needsPrune) return;
    needsPrune = false;
    const pending = inFlightSaves.slice();
    void Promise.all(pending)
      .then(() => store.prune(CANVAS_RASTER_MEMORY_BYTES))
      .catch(() => undefined);
  };
  /** 同步读回一批待记的卡面；编码和写盘在后台完成。 */
  const write = (limit: number) => {
    const ports = options.readPorts(),
      records = options.records();
    if (!ports || !records) return;
    const saves: Promise<void>[] = [];
    for (const [id, stamp] of [...dirty].slice(0, limit)) {
      dirty.delete(id);
      const raster = ports.readSettled(id);
      // 卡只露出一部分、高低两档并存，或已被更新的图替换：这次不记，原图也留着，等整张卡是同一档时再拼起来读回。
      if (!raster || raster.key !== stamp.key) continue;
      const existing = records.get(id);
      if (existing?.portable === stamp.portable && existing.scale === stamp.scale) {
        ports.closeSource(id);
        continue;
      }
      const captured = codec.capture(raster.tiles);
      ports.closeSource(id);
      if (!captured) {
        options.forget(id);
        continue;
      }
      const task = captured
        .encode()
        .then(image => {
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
        .catch(() => undefined)
        .finally(() => {
          const idx = inFlightSaves.indexOf(task);
          if (idx >= 0) inFlightSaves.splice(idx, 1);
        });
      inFlightSaves.push(task);
      saves.push(task);
    }
    if (saves.length) needsPrune = true;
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
      else {
        runPrune();
        options.idle();
      }
    }, delay);
  };
  return {
    /** 画布打开后先排一轮。切回时看得见的卡可能全部直接复用，一张都不用写，没有这一轮就走不到 idle。 */
    begin() {
      schedule(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
    },
    note(id: CanvasCardId, stamp: CanvasRasterMemoryStamp) {
      dirty.set(id, stamp);
      schedule(CANVAS_RASTER_MEMORY_WRITE_DELAY_MS);
    },
    /** 关闭画布前：趁内核还在，把还没写的全部读回来。 */
    flush() {
      timer.cancel();
      write(Infinity);
      dirty.clear();
      runPrune();
    },
  };
}
