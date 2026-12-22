import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { vi } from 'vitest';
import type { JsonValue } from '@app/schemas';
import type { EmbeddedMarkdownEditorOptions } from '@linnya/plugin-host-contract/renderer/embeddedMarkdownEditor';
import { createEditorFocusBoundary } from '@/domains/editor/shared/focus';
import type { MarkdownTableCellClipboardNotifications } from '../../../shared/markdown-content';
import { createEmbeddedMarkdownExtensions } from '../orchestration/createEmbeddedMarkdownExtensions';

export interface MountedTableCellEditor {
  readonly editor: Editor;
  readonly element: HTMLElement;
  readonly notifyPaste: ReturnType<typeof vi.fn>;
  readonly notifyDrop: ReturnType<typeof vi.fn>;
  readonly transactions: Array<{ readonly paste: unknown; readonly uiEvent: unknown; readonly scrolledIntoView: boolean }>;
  readonly dispose: () => void;
}

export function mountTableCellEditor(
  content: JsonValue,
  notifications?: MarkdownTableCellClipboardNotifications,
): MountedTableCellEditor {
  const element = document.createElement('div');
  document.body.append(element);
  const notifyPaste = vi.fn();
  const notifyDrop = vi.fn();
  const options: EmbeddedMarkdownEditorOptions = {
    element,
    content,
    label: '正文',
    onUpdate: vi.fn(),
  };
  const focus = createEditorFocusBoundary(element, () => {});
  const extensions = createEmbeddedMarkdownExtensions(options, focus, {
    notifyPaste: notifications?.notifyPaste ?? notifyPaste,
    notifyDrop: notifications?.notifyDrop ?? notifyDrop,
  });
  const schema = getSchema(extensions);
  const doc = schema.nodeFromJSON(content);
  const editorContent: JSONContent = doc.toJSON();
  const transactions: MountedTableCellEditor['transactions'] = [];
  const editor = new Editor({
    element,
    extensions,
    content: editorContent,
    editable: true,
    onTransaction: ({ transaction }) => {
      transactions.push({
        paste: transaction.getMeta('paste'),
        uiEvent: transaction.getMeta('uiEvent'),
        scrolledIntoView: transaction.scrolledIntoView,
      });
    },
  });
  return {
    editor,
    element,
    notifyPaste,
    notifyDrop,
    transactions,
    dispose: () => {
      editor.destroy();
      focus.destroy();
      element.remove();
    },
  };
}

export function typeText(view: EditorView, text: string): void {
  for (const character of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', handler =>
      handler(view, from, to, character, () => view.state.tr.insertText(character, from, to)),
    );
    if (!handled) {
      view.dispatch(view.state.tr.insertText(character, from, to));
    }
  }
}

export function findTextPosition(editor: Editor, text: string): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.isText && node.text?.includes(text)) {
      found = pos + node.text.indexOf(text);
    }
    return true;
  });
  if (found === null) throw new Error(`Text not found: ${text}`);
  return found;
}

export function findCellParagraphPosition(
  editor: Editor,
  cellType: 'tableHeader' | 'tableCell',
  index = 0,
): number {
  let count = 0;
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name === cellType) {
      if (count === index) {
        if (node.firstChild?.type.name !== 'paragraph') {
          throw new Error(`${cellType} does not start with a paragraph`);
        }
        found = pos + 2;
        return false;
      }
      count += 1;
    }
    return true;
  });
  if (found === null) throw new Error(`Cell not found: ${cellType} #${index}`);
  return found;
}

export function findTableCellByText(
  editor: Editor,
  text: string,
): { readonly pos: number; readonly cellType: 'tableHeader' | 'tableCell' } {
  let found: { pos: number; cellType: 'tableHeader' | 'tableCell' } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name !== 'tableCell' && node.type.name !== 'tableHeader') return true;
    if (node.textContent.includes(text)) {
      found = { pos: pos + 2, cellType: node.type.name };
      return false;
    }
    return true;
  });
  if (found === null) throw new Error(`Cell containing text not found: ${text}`);
  return found;
}

export interface PastePayload {
  readonly html?: string;
  readonly text?: string;
  readonly vscodeEditorData?: string;
}

export function dispatchPaste(editor: Editor, payload: PastePayload): Event {
  const values = new Map<string, string>();
  if (payload.html !== undefined) values.set('text/html', payload.html);
  if (payload.text !== undefined) values.set('text/plain', payload.text);
  if (payload.vscodeEditorData !== undefined) {
    values.set('vscode-editor-data', payload.vscodeEditorData);
  }
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    configurable: true,
    value: {
      getData: (type: string) => values.get(type) ?? '',
      setData: (type: string, value: string) => { values.set(type, value); },
      clearData: () => { values.clear(); },
      get types() { return [...values.keys()]; },
      files: [],
    },
  });
  editor.view.dom.dispatchEvent(event);
  return event;
}

export function dispatchDrop(
  editor: Editor,
  payload: PastePayload,
  targetPos: number,
): Event {
  const values = new Map<string, string>();
  if (payload.html !== undefined) values.set('text/html', payload.html);
  if (payload.text !== undefined) values.set('text/plain', payload.text);
  if (payload.vscodeEditorData !== undefined) {
    values.set('vscode-editor-data', payload.vscodeEditorData);
  }
  const posAtCoords = vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({
    pos: targetPos,
    inside: -1,
    affinity: 0,
  });
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    configurable: true,
    value: {
      getData: (type: string) => values.get(type) ?? '',
      setData: (type: string, value: string) => { values.set(type, value); },
      clearData: () => { values.clear(); },
      get types() { return [...values.keys()]; },
      files: [],
      effectAllowed: 'all',
      dropEffect: 'move',
    },
  });
  editor.view.dom.dispatchEvent(event);
  posAtCoords.mockRestore();
  return event;
}

export function sliceFromNode(node: ProseMirrorNode): Slice {
  return new Slice(Fragment.from(node), 0, 0);
}

export function tableWithEmptyBodyCell(): JsonValue {
  return {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [{ type: 'paragraph' }] },
              { type: 'tableHeader', content: [{ type: 'paragraph' }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'paragraph' }] },
              { type: 'tableCell', content: [{ type: 'paragraph' }] },
            ],
          },
        ],
      },
    ],
  };
}

export function legacyTableCellDocument(): JsonValue {
  return {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: '前文' }] },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '列' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                content: [
                  {
                    type: 'bulletList',
                    content: [
                      {
                        type: 'listItem',
                        content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧列表' }] }],
                      },
                    ],
                  },
                ],
              },
              {
                type: 'tableCell',
                content: [
                  {
                    type: 'codeBlock',
                    attrs: { language: 'ts' },
                    content: [{ type: 'text', text: 'const a = 1;' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: '后文' }] },
    ],
  };
}
