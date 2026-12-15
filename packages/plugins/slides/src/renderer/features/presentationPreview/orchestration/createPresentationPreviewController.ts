import type {
  PresentationPreviewPort,
  PresentationPreviewState,
} from '../definitions/presentationPreview';
import {
  readSlidesBackendFailureMessageRef,
  type SlidesBackendFailureMessageRef,
} from '../../../shared/backendFailureMessages';
import { presentationPreviewPageAfterRefresh } from '../functions/presentationPreviewPage';

/** 只渲染并保留选中页，旧请求不能把图片写入新页。 */
export function createPresentationPreviewController(input: PresentationPreviewPort) {
  let model: PresentationPreviewState['model'] = null;
  let bitmap: ImageBitmap | null = null;
  let page = 0;
  let generation = 0;
  let disposed = false;
  let abort: AbortController | undefined;
  const publish = (
    phase: PresentationPreviewState['phase'],
    failureMessage?: SlidesBackendFailureMessageRef | null,
  ) =>
    input.publish({
      model,
      bitmap,
      pageIndex: page,
      phase,
      ...(phase === 'failed' && failureMessage ? { failureMessage } : {}),
    });
  function release(): void {
    bitmap?.close();
    bitmap = null;
  }
  /** keepShown：文稿刚更新时沿用正在显示的画面，新页画好再换，不退回“正在生成”。 */
  async function show(pageIndex: number, keepShown: boolean): Promise<void> {
    if (!model || disposed || pageIndex < 0 || pageIndex >= model.slides.length) return;
    const ticket = ++generation;
    abort?.abort();
    abort = new AbortController();
    page = pageIndex;
    if (!keepShown) release();
    publish(bitmap ? 'ready' : 'loading');
    try {
      const next = await input.render(model, pageIndex, abort.signal);
      if (disposed || ticket !== generation) {
        next.close();
        return;
      }
      release();
      bitmap = next;
      publish('ready');
    } catch (error) {
      if (!disposed && ticket === generation) {
        input.report(error);
        release();
        publish('failed', readSlidesBackendFailureMessageRef(error));
      }
    }
  }
  let reading = 0;
  /** stay：文稿更新后的重读，留在原来那一页并沿用正在显示的画面；首次读取从第一页开始。 */
  async function read(stay: boolean): Promise<void> {
    const ticket = ++reading;
    try {
      const next = await input.read();
      // 读取期间又来了一次更新：以后来的为准。期间翻页不作废这次读取，按翻到的那一页定位。
      if (disposed || ticket !== reading) return;
      const target = stay ? presentationPreviewPageAfterRefresh(model, page, next) : 0;
      model = next;
      if (model.slides.length === 0) {
        generation++;
        abort?.abort();
        release();
        page = 0;
        publish('empty');
        return;
      }
      await show(target, stay);
    } catch (error) {
      if (!disposed && ticket === reading) {
        input.report(error);
        generation++;
        abort?.abort();
        release();
        // 读不到了（删除、移出项目）：旧文稿的页数和画面都不能留着。
        model = null;
        page = 0;
        publish('failed', readSlidesBackendFailureMessageRef(error));
      }
    }
  }
  return {
    select: (pageIndex: number) => show(pageIndex, false),
    load: () => read(false),
    /** 文稿内容变了：重新读取，留在原来那一页（按页的身份找，找不到按原位置）。 */
    refresh: () => read(true),
    dispose() {
      disposed = true;
      generation++;
      reading++;
      abort?.abort();
      release();
      model = null;
    },
  };
}
