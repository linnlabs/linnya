import type { HostFileLocator, JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import { shallowRef, watch, type Ref } from 'vue';
import { mergeFileLinks } from '../../../../shared/features/fileLinks/fileLinkPaths';
import { buildFilesValue, fileTransferSource, parseFilesValue, useFileLinksRuntime } from '../../fileLinks';
import type { BaseGridColumn } from '../definitions/gridTypes';

/**
 * 文件列的拖入与粘贴文件：路径只能由 Host 在原始 drop / paste 事件里交出，
 * 所以网格视口先登记成接收区，事件到来时同步向 Host 要，拿到后追加到这一格。
 * 粘贴的是文字（路径）时不走这里，走网格的普通粘贴和文件列登记项的 parsePaste。
 */
export function useGridFileDrop(options: {
  viewportRef: Ref<HTMLElement | null>;
  columnById: Ref<ReadonlyMap<string, BaseGridColumn>>;
  getRow: (index: number) => BaseWindowRow | undefined;
  writeCell: (index: number, columnId: string, value: JsonValue) => Promise<boolean>;
}) {
  const runtime = useFileLinksRuntime();
  const dropTarget = shallowRef<{ readonly rowIndex: number; readonly columnId: string } | null>(null);

  watch(
    options.viewportRef,
    (element, _previous, onCleanup) => {
      if (element && runtime.available) onCleanup(runtime.bindTransferTarget(element));
    },
    { immediate: true }
  );

  function editableFileCell(event: Event): { readonly rowIndex: number; readonly column: BaseGridColumn } | null {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const cellEl = target.closest<HTMLElement>('.base-grid__cell[data-row-index][data-column-id]');
    const rowIndex = Number(cellEl?.dataset.rowIndex);
    const column = options.columnById.value.get(cellEl?.dataset.columnId ?? '');
    if (!column || column.type !== 'file' || column.readonly || !Number.isSafeInteger(rowIndex) || rowIndex < 0) return null;
    return { rowIndex, column };
  }

  function append(rowIndex: number, columnId: string, added: readonly HostFileLocator[]): void {
    if (added.length === 0) return;
    // 取回路径要等 Host；写入时按那一刻的行内容合并，行版本也由写入方按当前行取。
    const row = options.getRow(rowIndex);
    if (!row) return;
    const next = mergeFileLinks(parseFilesValue(row.cells[columnId]), added);
    void options.writeCell(rowIndex, columnId, buildFilesValue(next));
  }

  /** 返回 true 表示这次拖动归文件列处理。 */
  function onDragOver(event: DragEvent): boolean {
    const cell = runtime.available ? editableFileCell(event) : null;
    if (!cell || !fileTransferSource(event.dataTransfer?.types)) {
      if (dropTarget.value) dropTarget.value = null;
      return false;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'link';
    const current = dropTarget.value;
    if (current?.rowIndex !== cell.rowIndex || current.columnId !== cell.column.id) {
      dropTarget.value = { rowIndex: cell.rowIndex, columnId: cell.column.id };
    }
    return true;
  }

  function onDragLeave(): void {
    dropTarget.value = null;
  }

  function onDrop(event: DragEvent): boolean {
    dropTarget.value = null;
    const cell = runtime.available ? editableFileCell(event) : null;
    const source = fileTransferSource(event.dataTransfer?.types);
    if (!cell || !source) return false;
    event.preventDefault();
    const { rowIndex, column } = cell;
    void runtime
      .takeTransfer('drop', { fromWorkspaceTree: source === 'workspaceTree' })
      .then(added => append(rowIndex, column.id, added));
    return true;
  }

  /** 选中文件格时粘贴从访达 / 文件资源管理器复制的文件。返回 true 表示已接手。 */
  function onPasteFiles(event: ClipboardEvent, rowIndex: number, column: BaseGridColumn): boolean {
    if (!runtime.available || column.type !== 'file' || column.readonly) return false;
    if (fileTransferSource(event.clipboardData?.types) !== 'files') return false;
    event.preventDefault();
    void runtime.takeTransfer('paste').then(added => append(rowIndex, column.id, added));
    return true;
  }

  function isCellFileDropTarget(rowIndex: number, columnId: string): boolean {
    const target = dropTarget.value;
    return Boolean(target && target.rowIndex === rowIndex && target.columnId === columnId);
  }

  return { onDragOver, onDragLeave, onDrop, onPasteFiles, isCellFileDropTarget };
}
