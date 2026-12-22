import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import type { CellSelection } from '@tiptap/pm/tables';
import type { TableRect } from '../ui/composables/types/tableAiTypes';

export interface ExtractedColumnReference {
  name: string;
  reference: string;
  range: string;
  rect: TableRect;
}

export interface ExtractedColumnReferenceContext {
  columnRefs: ExtractedColumnReference[];
  selectionRange: string;
  rawRect: TableRect;
  rowCount: number;
  columnCount: number;
}

export function extractColumnReferences(
  state: EditorState,
  selection: CellSelection
): ExtractedColumnReferenceContext | null;

export function getTableColumnHeaders(tableNode: ProseMirrorNode): string[];
