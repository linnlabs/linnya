import { getCurrentInstance, shallowRef } from 'vue';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { useGridRuntime } from './useGridRuntime';

export function useGridEmptyTableActions(
  {
    exposed,
    pasteAndFill,
    viewportRef,
  }: Pick<ReturnType<typeof useGridRuntime>, 'exposed' | 'pasteAndFill' | 'viewportRef'>,
  translate: () => GridTranslateFn,
  onAddRow: () => void,
  onImportCsv: () => void
) {
  const emptyGuideHint = shallowRef<string | null>(null);
  const currentInstance = getCurrentInstance();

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
    try {
      const readText =
        typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'
          ? navigator.clipboard.readText.bind(navigator.clipboard)
          : null;
      if (readText) {
        const text = await readText();
        if (text && text.trim().length > 0) {
          await pasteAndFill.pasteClipboardData({ text });
          return;
        }
      }
    } catch {
      // 剪贴板读取被拒时引导用户直接使用快捷键粘贴。
    }
    viewportRef.value?.focus({ preventScroll: true });
    emptyGuideHint.value = formatGridMessage(translate(), 'base.grid.emptyGuide.pasteHint');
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
