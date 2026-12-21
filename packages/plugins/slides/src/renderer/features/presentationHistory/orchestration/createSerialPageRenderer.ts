import type { SlideRasterRequest } from '@plugin/slides/shared/slideRasterization';

export type PageRenderer = (request: SlideRasterRequest, signal: AbortSignal) => Promise<ImageBitmap>;

/** 排队一页一页画：绘制在主线程上，滚动时进入视野的几页同时画会卡住滚动。取消的页轮到时直接跳过。 */
export function createSerialPageRenderer(render: PageRenderer): PageRenderer {
  let tail: Promise<unknown> = Promise.resolve();
  return (request, signal) => {
    const job = tail.then(() => {
      signal.throwIfAborted();
      return render(request, signal);
    });
    tail = job.catch(() => undefined);
    return job;
  };
}
