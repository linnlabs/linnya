import { describe, expect, it } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { getFormattedTableSelectionContent } from '../utils/tableContentUtils';
import { serializeTableRegion } from './tableAiUtils';

const tableSchema = new Schema({
  nodes: {
    doc: { content: 'rootBlock+' },
    text: { group: 'inline' },
    rootBlock: {
      group: 'block',
      attrs: { id: { default: null } },
      content: 'table',
    },
    table: {
      group: 'block',
      content: 'tableRow+',
      tableRole: 'table',
    },
    tableRow: {
      content: '(tableHeader | tableCell)+',
      tableRole: 'row',
    },
    tableHeader: {
      content: 'tableCellContentBlock',
      tableRole: 'header_cell',
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
    },
    tableCell: {
      content: 'tableCellContentBlock',
      tableRole: 'cell',
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
    },
    tableCellContentBlock: {
      content: 'text*',
      attrs: { id: { default: null }, blockType: { default: 'tableCellContent' } },
    },
  },
});

describe('TableBlock Markdown serialization pipe escaping', () => {
  it('escapes pipes and flattens newlines when serializing table selections and regions to Markdown', () => {
    const { doc, rootBlock, table, tableRow, tableHeader, tableCell, tableCellContentBlock } =
      tableSchema.nodes;
    const cell = (type: typeof tableHeader | typeof tableCell, id: string, text: string) =>
      type.createChecked(null, tableCellContentBlock.createChecked({ id }, [tableSchema.text(text)]));

    const document = doc.createChecked(null, [
      rootBlock.createChecked(
        { id: 'r-tbl' },
        table.createChecked(null, [
          tableRow.createChecked(null, [
            cell(tableHeader, 'h-1', 'Col|1'),
            cell(tableHeader, 'h-2', 'Col 2'),
          ]),
          tableRow.createChecked(null, [
            cell(tableCell, 'c-1', 'a|b\nc|d'),
            cell(tableCell, 'c-2', 'ok'),
          ]),
        ]),
      ),
    ]);

    let tablePos = -1;
    const cellPositions: number[] = [];
    document.descendants((node, pos) => {
      if (node.type.name === 'table' && tablePos < 0) tablePos = pos;
      if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cellPositions.push(pos);
    });

    const selection = CellSelection.create(document, cellPositions[0], cellPositions[cellPositions.length - 1]);
    const state = EditorState.create({ doc: document, selection });

    const formatted = getFormattedTableSelectionContent(state, 'markdown');
    expect(formatted.formatted).toBe('| Col\\|1 | Col 2 |\n| --- | --- |\n| a\\|b c\\|d | ok |');

    const tableNode = document.nodeAt(tablePos);
    if (!tableNode) throw new Error('Missing table node');
    const serialized = serializeTableRegion(
      state,
      tableNode,
      tablePos,
      { left: 0, right: 2, top: 0, bottom: 2 },
      'markdown',
    );
    expect(serialized).toBe('A | B\n--- | ---\nCol\\|1 | Col 2\na\\|b c\\|d | ok');
  });
});
