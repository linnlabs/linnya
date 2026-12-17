import { Extension } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { handlePaste as handleTableGridPaste } from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';
import {
  convertSliceForMarkdownTableCellTarget,
  convertSliceTableCells,
  createPlainTextPasteSlice,
  isMarkdownTableCellGridSlice,
  readSingleTextblockContent,
  sliceHasDisallowedBlocksForCellDrop,
  sliceHasDisallowedTableCellBlocks,
  sliceNeedsMarkdownTableCellConversion,
} from '../functions/tableCellClipboard';
import {
  isPositionInMarkdownTableCell,
  selectionTouchesMarkdownTableCell,
} from '../functions/tableCellLocations';

export interface MarkdownTableCellClipboardNotifications {
  readonly notifyPaste: () => void;
  readonly notifyDrop: () => void;
}

function dispatchPasteSlice(view: EditorView, slice: Slice): void {
  const transaction = view.state.tr
    .replaceSelection(slice)
    .scrollIntoView()
    .setMeta('paste', true)
    .setMeta('uiEvent', 'paste');
  view.dispatch(transaction);
}

export function createMarkdownTableCellClipboardExtension(
  notifications: MarkdownTableCellClipboardNotifications,
): Extension {
  return Extension.create({
    name: 'markdownTableCellClipboard',
    // 必须早于代码块扩展的 VS Code 粘贴处理和表格插件的网格粘贴。
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handlePaste(view: EditorView, event: ClipboardEvent, slice: Slice): boolean {
              const targetInCell = selectionTouchesMarkdownTableCell(view.state.selection);
              const clipboardData = event.clipboardData;
              const vscodeEditorData = clipboardData?.getData('vscode-editor-data') ?? '';
              const vscodeText = clipboardData?.getData('text/plain') ?? '';
              if (targetInCell && vscodeEditorData.length > 0 && vscodeText.length > 0) {
                const plainSlice = createPlainTextPasteSlice(
                  view.state.schema,
                  vscodeText,
                  view.state.selection.$from.marks(),
                );
                dispatchPasteSlice(view, plainSlice);
                notifications.notifyPaste();
                return true;
              }

              if (targetInCell) {
                if (!sliceNeedsMarkdownTableCellConversion(slice, true)) return false;
                const inlineContent = readSingleTextblockContent(slice);
                if (inlineContent) {
                  dispatchPasteSlice(view, new Slice(inlineContent, 0, 0));
                  return true;
                }
                const gridSlice = isMarkdownTableCellGridSlice(slice);
                const converted = convertSliceForMarkdownTableCellTarget(slice, view.state.schema);
                if (gridSlice) {
                  if (!handleTableGridPaste(view, event, converted)) {
                    dispatchPasteSlice(view, converted);
                  }
                } else {
                  dispatchPasteSlice(view, converted);
                }
                notifications.notifyPaste();
                return true;
              }

              if (!sliceHasDisallowedTableCellBlocks(slice)) return false;
              const converted = convertSliceTableCells(slice, view.state.schema);
              dispatchPasteSlice(view, converted);
              notifications.notifyPaste();
              return true;
            },
            handleDrop(view: EditorView, event: DragEvent, slice: Slice, moved: boolean): boolean {
              const eventPosition = view.posAtCoords({ left: event.clientX, top: event.clientY });
              if (!eventPosition) return false;
              const targetInCell = isPositionInMarkdownTableCell(
                view.state.doc,
                eventPosition.pos,
              );
              const internalDrag = moved || view.dragging !== null;
              const rejected = targetInCell
                ? sliceHasDisallowedBlocksForCellDrop(slice)
                : !internalDrag && sliceHasDisallowedTableCellBlocks(slice);
              if (!rejected) return false;
              notifications.notifyDrop();
              return true;
            },
          },
        }),
      ];
    },
  });
}
