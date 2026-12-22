import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { TableAiUndoStep } from './tableAiUndoStep';

export interface TableStateReadEditor {
  state: EditorState;
}

export interface TableCellWriteEditor extends TableStateReadEditor {
  readonly isDestroyed: boolean;
  view: {
    editable: boolean;
    dispatch(transaction: Transaction): void;
  };
}

export function insertOrAppendTextInCell(
  editor: TableCellWriteEditor,
  tableNode: ProseMirrorNode,
  tablePos: number,
  rowIndex: number,
  colIndex: number,
  textChunk: string,
  isAppend: boolean,
  undoStep: TableAiUndoStep
): boolean;
