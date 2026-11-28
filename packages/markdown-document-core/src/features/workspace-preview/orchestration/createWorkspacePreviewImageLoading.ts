import type { WorkspaceMarkdownPreviewInput } from '../definitions/workspacePreview';
import { waitForPreviewResource, type PendingWorkspacePreviewImage } from './prepareWorkspacePreviewBlock';

/**
 * 一份预览里正文图片的加载：立即取的、滚到附近才取的，以及释放。
 * 图片地址的寿命跟随正文：交付后才到的图片也在 signal 取消时停止，并由 dispose 归还。
 */
export function createWorkspacePreviewImageLoading(input: {
  readonly document: Document;
  readonly loadImage: WorkspaceMarkdownPreviewInput['loadImage'];
  /** 整份预览的寿命信号，释放时取消。 */
  readonly signal: AbortSignal;
}) {
  const releases: (() => void)[] = [];
  const waiting = new Map<Element, PendingWorkspacePreviewImage>();
  let observer: IntersectionObserver | undefined;
  const load = async ({ image, source }: PendingWorkspacePreviewImage) => {
    if (!input.loadImage) throw new Error('preview_image_loader_missing');
    // 位置已按清单尺寸占好，排出的宽高就是最终显示尺寸，加载方据此选档。
    const handle = await input.loadImage({ source, widthPx: image.offsetWidth, heightPx: image.offsetHeight, signal: input.signal });
    if (input.signal.aborted) {
      handle.release();
      throw input.signal.reason;
    }
    releases.push(handle.release);
    image.src = handle.url;
    await waitForPreviewResource(image.decode(), input.signal);
  };
  const watch = (view: Window & typeof globalThis) => {
    // 预览在自己的滚动容器里滚动：rootMargin 只放大窗口，不提前量滚动容器内的图片，
    // 所以用 scrollMargin 让图片在滚到之前一屏左右就开始取（Chromium 120 起支持）。
    const options: IntersectionObserverInit & { readonly scrollMargin: string } = { rootMargin: '400px', scrollMargin: '400px' };
    const watching = new view.IntersectionObserver(entries => {
      for (const entry of entries) {
        const item = waiting.get(entry.target);
        if (!entry.isIntersecting || !item) continue;
        waiting.delete(entry.target);
        watching.unobserve(entry.target);
        // 屏下图片取不到不影响已交付的正文：位置保留，标记后由样式呈现缺图。
        load(item).catch(() => {
          if (!input.signal.aborted) item.image.setAttribute('data-preview-image', 'failed');
        });
      }
    }, options);
    return watching;
  };
  return {
    load,
    /** 这些图片先按清单尺寸占位，接近可见范围再取。 */
    loadWhenNear(items: readonly PendingWorkspacePreviewImage[]) {
      const view = input.document.defaultView;
      if (items.length === 0 || !view) return;
      observer ??= watch(view);
      for (const item of items) {
        waiting.set(item.image, item);
        observer.observe(item.image);
      }
    },
    dispose() {
      observer?.disconnect();
      waiting.clear();
      for (const release of releases.splice(0)) release();
    },
  };
}
