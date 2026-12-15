import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import { computed, nextTick, watch, type Ref } from 'vue';
import type { Editor } from '@tiptap/vue-3';
import { preserveViewportDuringRelayout, type RenderVirtualizationEngine } from '../../RenderVirtualization';
import { DEFAULT_READING_TYPOGRAPHY, type ReadingTypography, type ReadingTypographyShortcut } from '../definitions/readingTypography';
import { readEditorReadingStyle, readReadingTypographyShortcut, stepReadingFontSize } from '../functions/readingTypography';
import { useReadingTypographyStore } from '../store/readingTypographyStore';
import { isMacReadingShortcutPlatform } from '../functions/readingTypographyPlatform';

interface ReadingTypographyViewOptions {
  readonly editor: Ref<Editor | null>;
  /** 文档视图根节点（.editor-main-content），排版变量挂在它上面。 */
  readonly container: Ref<HTMLElement | null>;
  readonly engine: RenderVirtualizationEngine | null;
  /** 正文高度整体变了，批注面板等跟着块位置走的东西要重排。 */
  readonly onRelayout: () => void;
}

/**
 * Markdown 文档视图接入阅读排版：给根节点算排版变量；字号或字体变化时保持正在读的位置；
 * 文档视图里按 ⌘= / ⌘− / ⌘0 调字号。
 */
export function useReadingTypographyView(options: ReadingTypographyViewOptions) {
  const store = useReadingTypographyStore();
  const typography = computed<ReadingTypography>(() => ({ fontSize: store.fontSize, font: store.font }));
  const style = computed(() => readEditorReadingStyle(typography.value));

  // flush: 'pre'：Vue 把新的排版变量写进 DOM 之前先记下视口中间的块，写进去以后再把它放回原位，读到一半换字号不跳。
  watch(typography, () => {
    const editor = options.editor.value;
    const container = options.container.value;
    if (!editor || editor.isDestroyed || !container || !options.engine) return;
    void preserveViewportDuringRelayout({
      editorRoot: editor.view.dom,
      scrollRoot: resolveEditorScrollRoot(editor),
      engine: options.engine,
      applyLayoutChange: () => nextTick(),
    }).then(options.onRelayout);
  }, { flush: 'pre' });

  const applyShortcut = (shortcut: ReadingTypographyShortcut): void => {
    // ⌘0 只把字号恢复到标准，字体留着；两项一起恢复用浮层里的“恢复默认”。
    if (shortcut === 'reset') store.setFontSize(DEFAULT_READING_TYPOGRAPHY.fontSize);
    else store.setFontSize(stepReadingFontSize(store.fontSize, shortcut === 'increase' ? 1 : -1));
  };

  function handleKeydown(event: KeyboardEvent): void {
    const shortcut = readReadingTypographyShortcut(event, isMacReadingShortcutPlatform());
    if (!shortcut) return;
    event.preventDefault();
    applyShortcut(shortcut);
  }

  return { style, handleKeydown };
}
