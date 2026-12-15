import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import { onBeforeUnmount, watch } from 'vue';
import type { Editor } from '@tiptap/core';
import { useFrameBatch } from '@linnya/renderer-ui';

/** 阅读线：滚动容器顶部往下这么多像素处的那一行，算作“正在读的地方”。 */
const READING_LINE_OFFSET = 64;

/**
 * 目录显示时，正文滚动就按阅读线换算出文档位置交给 `onPosition`，目录据此高亮当前章节；
 * 光标不动、只滚动阅读时也能跟上。目录关闭时不监听，大文档滚动不为隐藏的目录付出代价。
 *
 * 滚动事件不冒泡，在 document 上用捕获阶段统一接收，只认当前编辑器所在的滚动容器；
 * 切换文档、编辑器重建都不需要重新绑定。每帧最多算一次。
 */
export function useOutlineReadingPosition(input: {
  readonly editor: () => Editor | null;
  readonly active: () => boolean;
  readonly onPosition: (position: number) => void;
}): void {
  const frame = useFrameBatch(readPosition);

  function readPosition(): void {
    const editor = input.editor();
    const scroller = resolveEditorScrollRoot(editor);
    if (!editor || !scroller) return;
    const area = scroller.getBoundingClientRect();
    const content = editor.view.dom.getBoundingClientRect();
    // 滚到底时后面几节到不了阅读线；此时按可视区底部取位置，最后一节才会被高亮。
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    const hit = editor.view.posAtCoords({
      left: content.left + Math.min(content.width / 2, 48),
      top: atEnd ? Math.min(area.bottom, content.bottom) - 1 : area.top + READING_LINE_OFFSET,
    });
    if (hit) input.onPosition(hit.pos);
  }

  function schedule(event?: Event): void {
    const scroller = resolveEditorScrollRoot(input.editor());
    if (event && event.target !== scroller) return;
    frame.request();
  }

  function stop(): void {
    document.removeEventListener('scroll', schedule, { capture: true });
    frame.cancel();
  }

  watch(input.active, active => {
    stop();
    if (!active) return;
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    schedule();
  }, { immediate: true });

  onBeforeUnmount(stop);
}
