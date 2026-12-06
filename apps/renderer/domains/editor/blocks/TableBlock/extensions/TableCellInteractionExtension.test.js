// @vitest-environment jsdom

import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { tableNodes } from 'prosemirror-tables';
import { describe, expect, it, vi } from 'vitest';
import {
  findClosestElementFromTableEventTarget,
  TableCellInteractionExtension,
  TableCellInteractionPluginKey,
} from './TableCellInteractionExtension';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    paragraph: {
      group: 'block',
      content: 'text*',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
  },
});

const tableSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    paragraph: {
      group: 'block',
      content: 'text*',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    ...tableNodes({ tableGroup: 'block', cellContent: 'paragraph+', cellAttributes: {} }),
  },
});

function createInteractionPlugin() {
  const plugins = TableCellInteractionExtension.config.addProseMirrorPlugins.call({
    editor: {},
  });
  return plugins[0];
}

describe('TableCellInteractionExtension', () => {
  it('normalizes text-node event targets before closest lookup', () => {
    const cell = document.createElement('td');
    const text = document.createTextNode('cell');
    cell.appendChild(text);

    expect(findClosestElementFromTableEventTarget(text, 'td')).toBe(cell);
    expect(findClosestElementFromTableEventTarget(document, 'td')).toBeNull();
  });

  it('does not throw when document mousedown starts from a text node', () => {
    const plugin = createInteractionPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, schema.text('outside')),
    ]);
    let state = EditorState.create({ schema, doc, plugins: [plugin] });
    const tr = state.tr.setMeta(TableCellInteractionPluginKey, {
      activeCellPos: 1,
      showHandle: true,
      interactionMode: 'editing',
    });
    state = state.apply(tr);

    const editorView = {
      get state() {
        return state;
      },
      dispatch: vi.fn((transaction) => {
        state = state.apply(transaction);
      }),
    };
    const pluginView = plugin.spec.view(editorView);

    const container = document.createElement('div');
    const text = document.createTextNode('outside');
    container.appendChild(text);
    document.body.appendChild(container);

    expect(() => {
      text.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    }).not.toThrow();

    expect(editorView.dispatch).toHaveBeenCalledTimes(1);
    expect(TableCellInteractionPluginKey.getState(state).showHandle).toBe(false);

    pluginView.destroy();
    container.remove();
  });

  it('已在编辑一格时点同一张表的另一格，光标按点击位置落到那一格', () => {
    // 此前编辑状态下不设选区、只等浏览器原生落点读回，本次 dispatch 会把旧选区写回去，字打进原来的格。
    const plugin = createInteractionPlugin();
    const cell = (text) => tableSchema.nodes.table_cell.create(null, tableSchema.nodes.paragraph.create(null, tableSchema.text(text)));
    const doc = tableSchema.nodes.doc.create(null, [
      tableSchema.nodes.table.create(null, [tableSchema.nodes.table_row.create(null, [cell('aa'), cell('bb')])]),
    ]);
    let state = EditorState.create({ schema: tableSchema, doc, plugins: [plugin] });
    // 第一格 "aa" 的文字从 4 开始，第二格 "bb" 从 10 开始。
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)).setMeta(TableCellInteractionPluginKey, {
      activeCellPos: 2, showHandle: true, interactionMode: 'editing',
    }));
    const view = {
      get state() { return state; },
      dispatch: (transaction) => { state = state.apply(transaction); },
      posAtCoords: () => ({ pos: 11, inside: 8 }),
      hasFocus: () => true,
      focus: vi.fn(),
    };

    const handled = plugin.props.handleClick(view, 11, new MouseEvent('mouseup', { clientX: 10, clientY: 10 }));

    expect(handled).toBe(true);
    expect(state.selection.from).toBe(11);
    expect(TableCellInteractionPluginKey.getState(state).activeCellPos).toBe(8);
  });

  it('编辑中按住 Shift 点击时保留原选区，交给浏览器原生扩选', () => {
    const plugin = createInteractionPlugin();
    const cell = (text) => tableSchema.nodes.table_cell.create(null, tableSchema.nodes.paragraph.create(null, tableSchema.text(text)));
    const doc = tableSchema.nodes.doc.create(null, [
      tableSchema.nodes.table.create(null, [tableSchema.nodes.table_row.create(null, [cell('aaaa')])]),
    ]);
    let state = EditorState.create({ schema: tableSchema, doc, plugins: [plugin] });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4)).setMeta(TableCellInteractionPluginKey, {
      activeCellPos: 2, showHandle: true, interactionMode: 'editing',
    }));
    const view = {
      get state() { return state; },
      dispatch: (transaction) => { state = state.apply(transaction); },
      posAtCoords: () => ({ pos: 7, inside: 2 }),
      hasFocus: () => true,
      focus: vi.fn(),
    };

    plugin.props.handleClick(view, 7, new MouseEvent('mouseup', { clientX: 10, clientY: 10, shiftKey: true }));

    expect(state.selection.from).toBe(4);
  });
});
