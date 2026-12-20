import { nextTick, shallowRef } from 'vue';
import {
  createDocumentPreviewSurface,
  type DocumentPreviewSurfaceInput,
} from '@linnya/document-preview';
import { createDocumentPreviewDetailState } from '../store/documentPreviewDetailState';

/**
 * 新表面构建期间取消旧的在途构建，图片/图表迟到时不能覆盖换范围后的预览。
 * 已显示的旧表面留到新表面就绪再原地替换：宽度或主题一变就先清空，会空白几帧。
 * 正文把构建信号当作自己的释放信号，所以已显示表面的信号不再取消，只经 dispose 释放。
 */
export function createReadonlyDocumentSurface(input: {
  element: () => HTMLElement | null;
  report: (error: unknown) => void;
  ready: () => void;
  /** 长文交付后接着往下排的部分也排完了（没有续排时紧跟 ready）。 */
  completed?: () => void;
  build?: typeof createDocumentPreviewSurface;
}) {
  const state = createDocumentPreviewDetailState();
  const body = shallowRef<HTMLElement | null>(null);
  // 当前显示的表面是不是首屏，以及首屏是否被最大高度截断（没截断说明全文已在眼前，不必再换全文）。
  // 都随已显示的表面更新，而不是随请求更新：全文请求发出到排好之间，界面仍按首屏呈现。
  const firstScreen = shallowRef(false),
    clipped = shallowRef(false);
  let active: AbortController | undefined, release: (() => void) | undefined;
  function fail(failure: unknown) {
    release?.();
    release = undefined;
    body.value = null;
    firstScreen.value = false;
    clipped.value = false;
    state.set('failed');
    input.report(failure);
  }
  function clear() {
    active?.abort();
    active = undefined;
    release?.();
    release = undefined;
    body.value = null;
    firstScreen.value = false;
    clipped.value = false;
    state.set('idle');
  }
  return {
    phase: state.phase,
    body,
    firstScreen,
    clipped,
    clear,
    async render(
      options: Omit<DocumentPreviewSurfaceInput, 'document' | 'signal'> & {
        /** 缩略图场景外部已有文件名时，不挂载预览表面自带的标题行。 */
        readonly hideTitle?: boolean;
      },
      isCurrent: () => boolean
    ) {
      active?.abort();
      const cancellation = new AbortController();
      active = cancellation;
      state.set('loading');
      try {
        await nextTick();
        const element = input.element();
        if (!element || cancellation.signal.aborted || !isCurrent()) return;
        const { hideTitle, ...surfaceOptions } = options;
        const result = await (input.build ?? createDocumentPreviewSurface)({
          ...surfaceOptions,
          document: element.ownerDocument,
          signal: cancellation.signal,
        });
        if (cancellation.signal.aborted || !isCurrent()) {
          result.dispose();
          return;
        }
        if (hideTitle) {
          result.element.querySelector('.document-preview-title')?.remove();
        }
        element.replaceChildren(result.element);
        release?.();
        release = result.dispose;
        if (active === cancellation) active = undefined;
        body.value = result.body;
        firstScreen.value = result.element.classList.contains('document-preview-first-screen');
        clipped.value = result.element.classList.contains('document-preview-clipped');
        state.set('ready');
        input.ready();
        // 长文先交付开头、其余接着排：续排失败时只排出一半的正文不能当作全文，和构建失败同样处理。
        // 这份表面已被换掉或释放时，它的结果与当前显示无关。
        const displayed = () => release === result.dispose;
        result.completed.then(
          () => {
            if (displayed()) input.completed?.();
          },
          (failure: unknown) => {
            if (displayed()) fail(failure);
          }
        );
      } catch (failure) {
        if (!cancellation.signal.aborted && isCurrent()) fail(failure);
      }
    },
  };
}
