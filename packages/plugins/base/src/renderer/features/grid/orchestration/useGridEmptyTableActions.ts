import { getCurrentInstance, shallowRef } from 'vue';
import { triggerPaste } from '@plugin/renderer/windowPaste';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { useGridRuntime } from './useGridRuntime';

export function useGridEmptyTableActions(
  {
    exposed,
    viewportRef,
  }: Pick<ReturnType<typeof useGridRuntime>, 'exposed' | 'viewportRef'>,
  translate: () => GridTranslateFn,
  onAddRow: () => void,
  onImportCsv: () => void
) {
  const emptyGuideHint = shallowRef<string | null>(null);
  const currentInstance = getCurrentInstance();

  function showPasteHint(): void {
    emptyGuideHint.value = formatGridMessage(translate(), 'base.grid.emptyGuide.pasteHint');
  }

  function handleEmptyGuideAddRow(): void {
    emptyGuideHint.value = null;
    const hasHostListener = Boolean(currentInstance?.vnode.props?.onAddRow);
    if (hasHostListener) {
      onAddRow();
    } else {
      void exposed.insertRowBelowActiveAndSelectFirstCell();
    }
  }

  async function handleEmptyGuidePasteTable(): Promise<void> {
    emptyGuideHint.value = null;
    const viewport = viewportRef.value;
    if (!viewport) {
      showPasteHint();
      return;
    }
    viewport.focus({ preventScroll: true });
    let hasClipboardText = false;
    const observePaste = (event: ClipboardEvent) => {
      const html = event.clipboardData?.getData('text/html') ?? '';
      const text = event.clipboardData?.getData('text/plain') ?? '';
      hasClipboardText = Boolean(html || text);
    };
    // 只观察原始 paste 事件里的内容类型，粘贴本身仍由网格既有的粘贴处理执行。
    viewport.addEventListener('paste', observePaste, true);
    try {
      const result = await triggerPaste();
      if (!result.ok || !hasClipboardText) showPasteHint();
    } finally {
      viewport.removeEventListener('paste', observePaste, true);
    }
  }

  function handleEmptyGuideImportCsv(): void {
    emptyGuideHint.value = null;
    onImportCsv();
  }
  return {
    emptyGuideHint,
    handleEmptyGuideAddRow,
    handleEmptyGuidePasteTable,
    handleEmptyGuideImportCsv,
  };
}
