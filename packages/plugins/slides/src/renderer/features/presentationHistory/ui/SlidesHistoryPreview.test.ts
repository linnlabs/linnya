// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalizationStore,
} from '@/app/localization';
import type { PresentationRenderModel, SlideRenderModel } from '@plugin/slides/shared/renderModel';
import type { PresentationVersionComparison } from '@plugin/slides/shared/presentationVersionComparison';
import { SLIDES_IPC } from '@plugin/slides/shared/ipc';
import { SLIDES_HISTORY_MESSAGES } from '../definitions/historyMessages';
import SlidesHistoryPreview from './SlidesHistoryPreview.vue';

const ports = vi.hoisted(() => ({ read: vi.fn(), render: vi.fn() }));
afterEach(() => {
  unregisterMessageCatalogOwner(SLIDES_HISTORY_MESSAGES.owner);
  vi.unstubAllGlobals();
  ports.read.mockReset();
  ports.render.mockReset();
});
vi.mock('@plugin/renderer/pluginIpcClient', () => ({ invokeRendererPluginIpc: ports.read }));
vi.mock('../../slideRasterization', () => ({
  createThumbnailRasterRequest: (slide: unknown) => slide,
  renderSlideRasterToImageBitmap: ports.render,
}));

it('只读弹窗正文用按钮和左右键翻页，首尾不循环；键盘不接管外部，关闭释放所有图片', async () => {
  const model: PresentationRenderModel = {
    presentationId: 'doc',
    title: 'History',
    version: 1,
    sourceKind: 'generated',
    slideSize: { width: 10, height: 7.5, unit: 'in' },
    slides: Array.from({ length: 3 }, (_, index) => ({
      slideId: `s${index}`,
      index,
      layoutKey: 'freeform',
      background: { paint: { type: 'solid', color: '#FFFFFF' } },
      elements: [],
    })),
    capabilities: {
      hasSemanticRender: true,
      hasReferencePreview: false,
      hasHitTest: false,
      hasSelection: false,
    },
  };
  ports.read.mockResolvedValue({ success: true, data: model });
  const images: ImageBitmap[] = [];
  ports.render.mockImplementation(async () => {
    const image = { width: 10, height: 8, close: vi.fn() };
    images.push(image);
    return image;
  });
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  registerMessageCatalogs(SLIDES_HISTORY_MESSAGES);
  const host = document.createElement('div');
  document.body.append(host);
  const pinia = createPinia();
  const app = createApp({
    render: () => h(SlidesHistoryPreview, { documentId: 'doc', versionId: 'old' }),
  }).use(pinia);
  const flush = async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await nextTick();
  };
  try {
    app.mount(host);
    await flush();
    const preview = host.querySelector<HTMLElement>('.slides-readonly-preview')!;
    const nav = () => host.querySelector('.slides-readonly-navigation')!;
    const key = (value: string) =>
      preview.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
      );
    expect(document.activeElement).toBe(preview);
    expect(host.querySelector('select')).toBeNull();
    expect(nav().textContent).toContain('1 / 3');
    expect(nav().querySelector<HTMLButtonElement>('button')?.disabled).toBe(true);
    expect(host.querySelectorAll('canvas')).toHaveLength(1);
    expect(ports.render).toHaveBeenCalledTimes(1);
    key('ArrowLeft');
    await flush();
    expect(nav().textContent).toContain('1 / 3');
    key('ArrowRight');
    await flush();
    expect(nav().textContent).toContain('2 / 3');
    expect(host.querySelectorAll('canvas')).toHaveLength(1);
    expect(ports.render).toHaveBeenCalledTimes(2);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush();
    expect(nav().textContent).toContain('2 / 3');
    nav().querySelectorAll<HTMLButtonElement>('button')[1].click();
    await flush();
    key('ArrowRight');
    await flush();
    expect(nav().textContent).toContain('3 / 3');
    expect(nav().querySelectorAll<HTMLButtonElement>('button')[1].disabled).toBe(true);
    expect(ports.render).toHaveBeenCalledTimes(3);
    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(nav().querySelector('button')?.getAttribute('aria-label')).toBe('Previous slide');
    expect(ports.read).toHaveBeenCalledTimes(1);
  } finally {
    app.unmount();
    host.remove();
    context.mockRestore();
  }
  expect(images.every(image => vi.mocked(image.close).mock.calls.length === 1)).toBe(true);
});

/** jsdom 没有布局：观察到就当作进入视野。 */
class VisibleObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = '';
  readonly scrollMargin = '';
  readonly thresholds = [];
  constructor(private readonly notify: IntersectionObserverCallback) {}
  observe(target: Element): void {
    const rect = target.getBoundingClientRect();
    this.notify([{
      target, isIntersecting: true, intersectionRatio: 1, time: 0,
      boundingClientRect: rect, intersectionRect: rect, rootBounds: null,
    }], this);
  }
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
}

it('逐页对比：说清每页的去向，点开放大后可切换两版并返回；换一个版本仍停在对比，换一份文稿从预览开始；关闭释放所有图片', async () => {
  vi.stubGlobal('IntersectionObserver', VisibleObserver);
  const slide = (slideId: string): SlideRenderModel => ({
    slideId, index: 0, layoutKey: 'freeform',
    background: { paint: { type: 'solid', color: '#FFFFFF' } }, elements: [],
  });
  const slideSize = { width: 10, height: 5.625, unit: 'in' } as const;
  const comparison = (selected: 'before' | 'after'): PresentationVersionComparison => ({
    selected,
    before: { versionId: 'old', createdAt: Date.UTC(2026, 11, 21, 4), slideSize },
    after: { versionId: 'new', createdAt: Date.UTC(2026, 11, 21, 5), slideSize },
    pages: [
      { kind: 'same', beforePageNumber: 1, afterPageNumber: 1 },
      { kind: 'added', after: { pageNumber: 2, slide: slide('added'), marks: [] } },
      {
        kind: 'changed', scope: 'content',
        before: { pageNumber: 2, slide: slide('before'), marks: [{ x: 1, y: 1, w: 5, h: 1 }] },
        after: { pageNumber: 3, slide: slide('after'), marks: [{ x: 1, y: 1, w: 5, h: 1 }, { x: 1, y: 3, w: 5, h: 1 }] },
      },
      { kind: 'same', beforePageNumber: 4, afterPageNumber: 4 },
      { kind: 'same', beforePageNumber: 5, afterPageNumber: 5 },
      { kind: 'moved', beforePageNumber: 3, afterPageNumber: 6 },
      { kind: 'removed', before: { pageNumber: 6, slide: slide('removed'), marks: [] } },
    ],
  });
  ports.read.mockImplementation(async (_plugin: string, channel: string, payload: { versionId: string }) => (
    channel === SLIDES_IPC.historyCompare
      ? { success: true, data: payload.versionId === 'only' ? null : comparison(payload.versionId === 'new' ? 'after' : 'before') }
      : { success: false, error: '本用例只看对比' }
  ));
  const images: ImageBitmap[] = [];
  ports.render.mockImplementation(async () => {
    const image = { width: 10, height: 6, close: vi.fn() };
    images.push(image);
    return image;
  });
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  registerMessageCatalogs(SLIDES_HISTORY_MESSAGES);
  const host = document.createElement('div');
  document.body.append(host);
  const versionId = ref('old');
  const documentId = ref('doc');
  const app = createApp({
    render: () => h(SlidesHistoryPreview, {
      key: `${documentId.value}/${versionId.value}`, documentId: documentId.value, versionId: versionId.value,
    }),
  }).use(createPinia());
  const flush = async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      await nextTick();
    }
  };
  const buttonNamed = (name: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === name);
  const lines = () => [...host.querySelectorAll('.slides-compare-list p')].map(line => line.textContent?.trim());
  const marks = (root: ParentNode) => root.querySelectorAll('.slides-compared-page__mark').length;
  try {
    app.mount(host);
    await flush();
    buttonNamed('逐页对比')?.click();
    await flush();
    // 选中旧版：增删页说恢复后的结果，页码错开的页写明是当前版本的页码。
    expect(lines()).toEqual([
      '第 1 页没有变化',
      '当前第 2 页后来新增，恢复后会去掉', '这一版没有这一页',
      '当前第 3 页有改动，原来是第 2 页',
      '第 4–5 页没有变化',
      '当前第 6 页只换了位置，原来是第 3 页',
      '这一版第 6 页后来删除，恢复后会回来', '当前版本没有这一页',
    ]);
    expect(marks(host)).toBe(3);

    const opener = host.querySelector<HTMLButtonElement>('[aria-label^="放大查看当前第 3 页，这一版"]');
    opener?.click();
    await flush();
    const enlarged = () => host.querySelector<HTMLElement>('.slides-compare-enlarged');
    expect(marks(enlarged()!)).toBe(1);
    expect(host.querySelector('.slides-history-bar')?.hasAttribute('inert')).toBe(true);
    enlarged()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click();
    await flush();
    expect(marks(enlarged()!)).toBe(2);
    // Esc 只退回对比列表，不把整个历史窗口关掉；焦点回到刚才点的那一页。
    const escaped = vi.fn();
    document.addEventListener('keydown', escaped);
    enlarged()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    document.removeEventListener('keydown', escaped);
    expect(escaped).not.toHaveBeenCalled();
    expect(enlarged()).toBeNull();
    expect(document.activeElement).toBe(opener);

    // 换到当前版本：不跳回预览，改成和上一版比，只说这一版做了什么。
    versionId.value = 'new';
    await flush();
    expect(host.querySelector('.slides-compare-columns')?.textContent).toContain('上一版 · ');
    expect(lines()).toContain('第 2 页新增');
    expect(lines()).toContain('上一版第 6 页已删除');
    versionId.value = 'only';
    await flush();
    expect(host.textContent).toContain('目前只有这一个版本');
    documentId.value = 'other';
    await flush();
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('预览');
  } finally {
    app.unmount();
    host.remove();
    context.mockRestore();
    warn.mockRestore();
  }
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  expect(images.length).toBeGreaterThan(0);
  expect(images.every(image => vi.mocked(image.close).mock.calls.length === 1)).toBe(true);
});
