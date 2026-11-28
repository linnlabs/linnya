import type {
  CanvasRasterMemory,
  CanvasRasterMemoryCodec,
  CanvasRasterMemoryPorts,
  CanvasRasterMemoryStore,
} from '../definitions/rasterMemory';
import { createCanvasRasterCapture } from './createCanvasRasterCapture';
import { createCanvasRasterRecall } from './createCanvasRasterRecall';

/**
 * 记住每张卡上次显示的画面，下次打开时先画它，正式内容出好再替换。
 * 记住的画面只是过渡：正式内容总会重新出图，所以这里不判断画面是否过期，
 * 只保证环境变了（主题、尺寸等）或引用的文档不可见时不给出。
 */
export function createCanvasRasterMemory(options: {
  readonly canvasId: string;
  readonly store: CanvasRasterMemoryStore;
  readonly codec: CanvasRasterMemoryCodec;
  /** 记录读完后立刻去确认这些文档是否仍可见，与画布内容的读取并行。 */
  readonly prepareReferences: (documentIds: readonly string[]) => void;
}): CanvasRasterMemory {
  const { canvasId, store } = options;
  let ports: CanvasRasterMemoryPorts | null = null;
  const recall = createCanvasRasterRecall({ ...options, changed: () => ports?.changed() });
  const capture = createCanvasRasterCapture({
    ...options,
    records: recall.records,
    forget: recall.forget,
    readPorts: () => ports,
    // 到这时可见的卡都已换上正式图。
    idle: recall.releaseUnused,
  });
  return {
    ready: recall.ready,
    connect(next) {
      ports = next;
    },
    remembers: recall.remembers,
    recall: recall.recall,
    forget: recall.forget,
    dismiss: recall.dismiss,
    settled(id, stamp) {
      recall.dismiss(id);
      capture.note(id, stamp);
    },
    disconnect() {
      capture.flush();
      const records = recall.records();
      if (ports && records) {
        // 已从画布删掉的卡不再占磁盘。
        const removed = [...records.keys()].filter(id => !ports?.hasCard(id));
        for (const id of removed) records.delete(id);
        if (removed.length) void store.remove(canvasId, removed).catch(() => undefined);
      }
      ports = null;
      recall.close();
    },
  };
}
