import type {
  CanvasRasterMemory,
  CanvasRasterMemoryCodec,
  CanvasRasterMemoryPorts,
  CanvasRasterMemoryStore,
} from '../definitions/rasterMemory';
import { createCanvasRasterCapture } from './createCanvasRasterCapture';
import { createCanvasRasterRecall } from './createCanvasRasterRecall';

/**
 * 记住每张卡上次显示的画面，下次打开时先画它。引用了外部文档的卡，正式内容出好再替换；
 * 自包含的卡由出图编排核对内容与采样，一致就直接当正式图用。这里不判断画面是否过期，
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
    idle: recall.releaseUnused,
  });
  return {
    ready: recall.ready,
    connect(next) {
      ports = next;
    },
    remembers: recall.remembers,
    recall(id, base, authorized) {
      const remembered = recall.recall(id, base, authorized);
      // 切回时看得见的卡可能全部直接用上次的画面，一张都不用写：给出过就排一轮，没用上的才放得掉。
      // 不从打开画布算起：内容读得慢时，画面还没来得及用就先放掉了。
      if (remembered && remembered !== 'pending') capture.schedule();
      return remembered;
    },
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
