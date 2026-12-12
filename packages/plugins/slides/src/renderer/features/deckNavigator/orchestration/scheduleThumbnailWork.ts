import { createTimer, onBrowserIdle, onNextFrame } from '@linnya/renderer-ui';

/** 先让主画布提交一帧，再在空闲时间绘制一张，避免四页并发挤占交互帧。 */
export function scheduleThumbnailWork(work: () => void): () => void {
  const deadline = createTimer();
  let cancelIdle: (() => void) | undefined;
  const cancelFrame = onNextFrame(() => {
    // 持续交互时可能一直没有空闲帧。缩略图必须推进，空闲和 100 ms 期限只取先到的一次。
    cancelIdle = onBrowserIdle(() => {
      deadline.cancel();
      work();
    });
    deadline.start(() => {
      cancelIdle?.();
      work();
    }, 100);
  });
  return () => {
    cancelFrame();
    cancelIdle?.();
    deadline.cancel();
  };
}
