import type { CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import type { CanvasKernel } from '../kernel';
import { canvasEditingCamera } from '../functions/canvasEditingCamera';

/** 进入正文前等待精确位图；切换选择或关闭后不接纳旧异步请求。 */
export function createCanvasCardOpening(options: {
  readonly kernel: Pick<CanvasKernel, 'readCamera' | 'setCamera' | 'finishTransitions'>;
  readonly readCard: (id: CanvasCardId) => CanvasCard | undefined;
  readonly finish: () => Promise<boolean>;
  readonly cameraChanged: () => void;
  readonly prepare: (id: CanvasCardId) => Promise<'ready' | 'unavailable'>;
  readonly openText: (id: CanvasCardId, signal: AbortSignal) => Promise<void>;
  readonly openLockedText?: (card: Extract<CanvasCard, { type: 'text' }>) => void;
  readonly openMedia: (card: CanvasCard) => Promise<void> | undefined;
  /** 分区没有正文：打开就是就地改标题。 */
  readonly openSection: (id: CanvasCardId) => void;
  /** 每次进入正文都报告精确预览是否就绪：同一张卡这次成功了，上次的失败提示要撤掉。 */
  readonly prepared: (id: CanvasCardId, outcome: 'ready' | 'unavailable') => void;
  readonly opened?: (id: CanvasCardId) => void;
}) {
  let generation = 0,
    disposed = false;
  let cancellation: AbortController | null = null;
  const openTextCard = async (
    card: Extract<CanvasCard, { type: 'text' }>,
    token: number,
    signal: AbortSignal
  ) => {
    if (card.locked && options.openLockedText) {
      options.openLockedText(card);
      if (!disposed && token === generation) options.opened?.(card.id);
      return;
    }
    const camera = canvasEditingCamera(card, options.kernel.readCamera());
    if (camera) {
      options.kernel.setCamera(camera);
      options.cameraChanged();
    }
    const prepared = await options.prepare(card.id);
    if (disposed || token !== generation) return;
    options.prepared(card.id, prepared);
    await options.openText(card.id, signal);
    if (!disposed && token === generation) options.opened?.(card.id);
  };
  return {
    async open(id: CanvasCardId) {
      cancellation?.abort();
      const controller = new AbortController();
      cancellation = controller;
      const token = ++generation;
      if (!(await options.finish()) || disposed || token !== generation) return;
      options.kernel.finishTransitions([id]);
      const card = options.readCard(id);
      if (!card) return;
      if (card.type === 'section') return options.openSection(id);
      if (card.type !== 'text') return void (await options.openMedia(card));
      await openTextCard(card, token, controller.signal);
    },
    cancel() {
      generation += 1;
      cancellation?.abort();
    },
    dispose() {
      disposed = true;
      generation += 1;
      cancellation?.abort();
    },
  };
}
