import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import type { StoreDefinition } from 'pinia';

export interface LatexBlockTarget {
  blockPos: number;
  blockNode: Node;
}

export interface LatexBlockDraft extends LatexBlockTarget {
  anchor: HTMLElement;
}

export interface LatexEditorState {
  isPanelVisible: boolean;
  targetNodeId: string | null;
  currentSource: string;
  originalSource: string;
  referenceElement: HTMLElement | null;
  editorInstance: Editor | null;
}

export interface LatexEditorActions {
  getEditor(): Editor | null;
  setPanelVisible(visible: boolean): void;
  resetHiddenPanel(): void;
  showPanel(
    nodeId: string | null,
    initialSource: string,
    reference: HTMLElement | null,
    editor?: Editor | null
  ): void;
  updateSource(source: string): void;
  setReferenceElement(reference: HTMLElement | null): void;
  setEditor(editor: Editor): void;
}

/** JS store 的现有公开合同，供生产 NodeView 与类型化集成测试共同消费。 */
export type LatexEditorStoreDefinition = StoreDefinition<
  'latexEditor',
  LatexEditorState,
  { isSourceValid: (state: LatexEditorState) => boolean },
  LatexEditorActions
>;
