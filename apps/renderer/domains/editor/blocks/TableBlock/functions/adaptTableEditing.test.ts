import { describe, expect, it } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { CellSelection, TableMap, tableEditing, tableEditingKey, tableNodes } from '@tiptap/pm/tables';
import { markRemoteDocumentTransaction } from '../../../core/transactions/editorTransactionMeta';
import { adaptTableEditing } from './adaptTableEditing';

const schema = new Schema({
  nodes: {
    doc: { content: 'rootBlock+' },
    rootBlock: { content: 'paragraph | table' },
    paragraph: { content: 'text*' },
    text: {},
    ...tableNodes({ tableGroup: 'block', cellContent: 'paragraph+', cellAttributes: {} }),
  },
});

function paragraph(text: string) {
  return schema.node('paragraph', null, schema.text(text));
}

function documentWithTable(text: string, uneven = false) {
  const row = (cells: string[]) => schema.node('table_row', null,
    cells.map(value => schema.node('table_cell', null, paragraph(value))));
  const table = schema.node('table', null, [row(['区域', '说明']), row(uneven ? ['东岸'] : ['东岸', '复核'])]);
  return schema.node('doc', null, [paragraph(text), table, paragraph('结尾')].map(child =>
    schema.node('rootBlock', null, child)));
}

function replace(uneven: boolean, selectTable: boolean) {
  const state = EditorState.create({
    doc: documentWithTable('初稿'),
    plugins: [adaptTableEditing(tableEditing())],
  });
  const next = documentWithTable('修订后的正文', uneven);
  const tr = state.tr.replaceWith(0, state.doc.content.size, next.content);
  tr.setSelection(selectTable
    ? NodeSelection.create(tr.doc, tr.doc.child(0).nodeSize + 1)
    : TextSelection.create(tr.doc, 2));
  return state.apply(markRemoteDocumentTransaction(tr));
}

describe('批量对齐正文中的表格', () => {
  it('保留合法表格、光标和上游单元格插件', () => {
    const state = replace(false, false);
    expect(state.doc.eq(documentWithTable('修订后的正文'))).toBe(true);
    expect(state.selection.from).toBe(2);
    expect(tableEditingKey.get(state)?.props.handlePaste).toBeTypeOf('function');
  });

  it('同批引入缺格的表格时，光标留在表外仍补齐单元格', () => {
    const state = replace(true, false);
    const table = state.doc.child(1).child(0);
    expect(TableMap.get(table).problems).toBeNull();
    expect(table.child(1).childCount).toBe(2);
    expect(table.child(1).textContent).toBe('东岸');
  });

  it('整表节点选区仍由上游转换为单元格选区', () => {
    const state = replace(false, true);
    expect(state.selection).toBeInstanceOf(CellSelection);
    expect(state.doc.eq(documentWithTable('修订后的正文'))).toBe(true);
  });
});
