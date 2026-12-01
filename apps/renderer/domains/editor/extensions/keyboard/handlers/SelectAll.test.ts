// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Schema } from 'prosemirror-model';
import { AllSelection, EditorState, TextSelection } from 'prosemirror-state';
import { CellSelection } from '@tiptap/pm/tables';
import { describe, expect, it } from 'vitest';
import { handleProgressiveSelectAll } from './SelectAll';

function triggerSelectAll(editor: Editor) {
  return handleProgressiveSelectAll({
    state: editor.state,
    dispatch: (tr) => editor.view.dispatch(tr),
    selection: editor.state.selection,
  });
}

function triggerSelectAllOnState(state: EditorState) {
  let nextState = state;
  const handled = handleProgressiveSelectAll({
    state,
    dispatch: (tr) => {
      nextState = state.apply(tr);
    },
    selection: state.selection,
  });
  return { handled, state: nextState };
}

describe('handleProgressiveSelectAll', () => {
  it('普通段落中首次全选当前块文本，第二次扩选全篇文档', () => {
    const editor = new Editor({
      extensions: [StarterKit],
      content: '<p>First block</p><p>Second block</p>',
    });

    editor.commands.setTextSelection(3);
    expect(triggerSelectAll(editor)).toBe(true);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe('First block');
    expect(editor.state.selection instanceof AllSelection).toBe(false);

    expect(triggerSelectAll(editor)).toBe(true);
    expect(editor.state.selection instanceof AllSelection).toBe(true);
    editor.destroy();
  });

  it('表格单元格中按 单元格 -> 整张表格 -> 全篇文档 渐进扩选', () => {
    const schema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] },
        text: { group: 'inline' },
        table: { group: 'block', content: 'tableRow+', tableRole: 'table', toDOM: () => ['table', ['tbody', 0]] },
        tableRow: { content: '(tableHeader|tableCell)+', tableRole: 'row', toDOM: () => ['tr', 0] },
        tableHeader: {
          content: 'paragraph+',
          tableRole: 'header_cell',
          attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
          toDOM: () => ['th', 0],
        },
        tableCell: {
          content: 'paragraph+',
          tableRole: 'cell',
          attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
          toDOM: () => ['td', 0],
        },
      },
    });
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, schema.text('Before')),
      schema.nodes.table.create(null, [
        schema.nodes.tableRow.create(null, [
          schema.nodes.tableHeader.create(null, schema.nodes.paragraph.create(null, schema.text('ColA'))),
          schema.nodes.tableHeader.create(null, schema.nodes.paragraph.create(null, schema.text('ColB'))),
        ]),
        schema.nodes.tableRow.create(null, [
          schema.nodes.tableCell.create(null, schema.nodes.paragraph.create(null, schema.text('Val1'))),
          schema.nodes.tableCell.create(null, schema.nodes.paragraph.create(null, schema.text('Val2'))),
        ]),
      ]),
      schema.nodes.paragraph.create(null, schema.text('After')),
    ]);

    let colAPos = 0;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'ColA') colAPos = pos + 1;
    });
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, colAPos) });

    // 1. 选满单元格 ColA
    ({ state } = triggerSelectAllOnState(state));
    expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe('ColA');
    expect(state.selection instanceof CellSelection).toBe(false);

    // 2. 扩选到整张表格
    ({ state } = triggerSelectAllOnState(state));
    expect(state.selection instanceof CellSelection).toBe(true);

    // 3. 扩选到整篇文档
    ({ state } = triggerSelectAllOnState(state));
    expect(state.selection instanceof AllSelection).toBe(true);
  });
});
