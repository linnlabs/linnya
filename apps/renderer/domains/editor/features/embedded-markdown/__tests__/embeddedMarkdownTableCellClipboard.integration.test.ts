// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { CellSelection } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it } from 'vitest';
import type { JsonValue } from '@app/schemas';
import { parseEmbeddedMarkdown } from '..';
import {
  dispatchDrop,
  dispatchPaste,
  findCellParagraphPosition,
  findTextPosition,
  legacyTableCellDocument,
  mountTableCellEditor,
  sliceFromNode,
  tableWithEmptyBodyCell,
} from './tableCellEditorFixture';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function cellNode(editor: Editor, cellType: 'tableHeader' | 'tableCell', index = 0): ProseMirrorNode {
  let count = 0;
  let found: ProseMirrorNode | null = null;
  editor.state.doc.descendants(node => {
    if (found !== null) return false;
    if (node.type.name === cellType && count === index) {
      found = node;
      return false;
    }
    if (node.type.name === cellType) count += 1;
    return true;
  });
  if (found === null) throw new Error(`Cell not found: ${cellType}`);
  return found;
}

function findFirstNode(editor: Editor, typeName: string): ProseMirrorNode {
  let found: ProseMirrorNode | null = null;
  editor.state.doc.descendants(node => {
    if (found !== null) return false;
    if (node.type.name === typeName) {
      found = node;
      return false;
    }
    return true;
  });
  if (found === null) throw new Error(`Node not found: ${typeName}`);
  return found;
}

function cellParagraphTexts(cell: ProseMirrorNode): string[] {
  const texts: string[] = [];
  cell.forEach(child => {
    if (child.type.name === 'paragraph') texts.push(child.textContent);
  });
  return texts;
}

function twoTableDocument(sourceOldCells = false): JsonValue {
  const cell = (text: string) => ({
    type: 'tableCell',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  const sourceCells = sourceOldCells
    ? [
        {
          type: 'tableCell',
          content: [{
            type: 'bulletList',
            content: [{
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧项' }] }],
            }],
          }],
        },
        {
          type: 'tableCell',
          content: [{
            type: 'codeBlock',
            attrs: { language: 'ts' },
            content: [{ type: 'text', text: 'const a = 1;\nconst b = 2;' }],
          }],
        },
      ]
    : [cell('来源甲'), cell('来源乙')];
  return {
    type: 'doc',
    content: [
      { type: 'table', content: [{ type: 'tableRow', content: sourceCells }] },
      { type: 'paragraph', content: [{ type: 'text', text: '间隔' }] },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '目标甲' }] }] },
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: '目标乙' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }, { type: 'tableCell', content: [{ type: 'paragraph' }] }],
          },
        ],
      },
    ],
  };
}

function readDocumentContent(document: JsonValue): JsonValue[] {
  if (typeof document !== 'object' || document === null || Array.isArray(document) || !Array.isArray(document.content)) {
    throw new Error('Invalid table fixture');
  }
  return document.content;
}

function tableBodyCellPositions(editor: Editor): number[] {
  const positions: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'tableCell') positions.push(pos);
    return true;
  });
  return positions;
}

function pasteConvertedCases(): ReadonlyArray<{
  readonly label: string;
  readonly payload: { readonly html: string; readonly text?: string };
  readonly verify: (cell: ProseMirrorNode) => void;
}> {
  return [
    {
      label: 'unordered list',
      payload: { html: '<ul><li>一</li><li>二</li></ul>' },
      verify: cell => expect(cellParagraphTexts(cell)).toEqual(['- 一', '- 二']),
    },
    {
      label: 'ordered list with start',
      payload: { html: '<ol start="3"><li>甲</li><li>乙</li></ol>' },
      verify: cell => expect(cellParagraphTexts(cell)).toEqual(['3. 甲', '4. 乙']),
    },
    {
      label: 'task list',
      payload: {
        html: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div>完成</div></li><li data-type="taskItem" data-checked="false"><div>未完成</div></li></ul>',
      },
      verify: cell => expect(cellParagraphTexts(cell)).toEqual(['[x] 完成', '[ ] 未完成']),
    },
    {
      label: 'headings with inline style',
      payload: { html: '<h2>标题 <strong>加粗</strong></h2><h3>小标题</h3>' },
      verify: cell => {
        expect(cellParagraphTexts(cell)).toEqual(['标题 加粗', '小标题']);
        expect(JSON.stringify(cell.toJSON())).toContain('"type":"bold"');
      },
    },
    {
      label: 'pre code block with blank line',
      payload: { html: '<pre><code>第一行\n\n第三行</code></pre>' },
      verify: cell => expect(cellParagraphTexts(cell)).toEqual(['第一行', '', '第三行']),
    },
    {
      label: 'block math',
      payload: { html: '<div data-type="block-math" data-latex="a\nb"></div>' },
      verify: cell => {
        const paragraph = cell.firstChild;
        expect(paragraph?.firstChild?.type.name).toBe('inlineMath');
        expect(paragraph?.firstChild?.attrs.latex).toBe('a b');
      },
    },
    {
      label: 'horizontal rule',
      payload: { html: '<hr>' },
      verify: cell => expect(cellParagraphTexts(cell)).toEqual(['---']),
    },
    {
      label: 'nested table inside blockquote',
      payload: {
        html: '<blockquote><table><tbody><tr><td><p>甲</p><p>甲二</p></td><td>乙</td></tr><tr><td>丙</td><td>丁</td></tr></tbody></table></blockquote>',
      },
      verify: cell => {
        expect(cellParagraphTexts(cell)).toEqual(['甲甲二\t乙', '丙\t丁']);
        expect(cell.firstChild?.child(1).type.name).toBe('hardBreak');
      },
    },
  ];
}

describe('embedded Markdown table-cell clipboard', () => {
  it('网页列表、标题、pre、公式、分割线和嵌套表格粘贴进格子后转成文字，一次提示、一次撤销', () => {
    for (const testCase of pasteConvertedCases()) {
      const mounted = mountTableCellEditor(tableWithEmptyBodyCell());
      cleanups.push(mounted.dispose);
      const initial = mounted.editor.getJSON();
      mounted.editor.commands.setTextSelection(findCellParagraphPosition(mounted.editor, 'tableCell'));
      dispatchPaste(mounted.editor, testCase.payload);
      expect(mounted.editor.getJSON(), testCase.label).not.toEqual(initial);
      testCase.verify(cellNode(mounted.editor, 'tableCell', 0));
      expect(mounted.notifyPaste, testCase.label).toHaveBeenCalledOnce();
      expect(mounted.notifyDrop, testCase.label).not.toHaveBeenCalled();
      if (testCase.label === 'unordered list') {
        expect(mounted.transactions.some(transaction =>
          transaction.paste === true && transaction.uiEvent === 'paste' && transaction.scrolledIntoView
        )).toBe(true);
      }
      mounted.editor.commands.undo();
      expect(mounted.editor.getJSON(), testCase.label).toEqual(initial);
    }
  });

  it('从列表、标题、代码里复制几个字粘进格子，就是这几个字，不加列表符号也不提示', () => {
    const inline = (text: string) => [{ type: 'text', text }];
    const source: JsonValue = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: inline('标题文字') },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: inline('列表第一项') }] }] },
      { type: 'codeBlock', attrs: { language: 'ts' }, content: inline('const a = 1') },
      ...readDocumentContent(tableWithEmptyBodyCell()),
    ] };
    for (const [text, word] of [['标题文字', '文字'], ['列表第一项', '第一'], ['const a = 1', 'const']] as const) {
      const { editor, notifyPaste, dispose } = mountTableCellEditor(source);
      cleanups.push(dispose);
      const from = findTextPosition(editor, text) + text.indexOf(word);
      const copied = editor.view.serializeForClipboard(editor.state.doc.slice(from, from + word.length, true)).dom.innerHTML;
      editor.commands.setTextSelection(findCellParagraphPosition(editor, 'tableCell'));
      dispatchPaste(editor, { html: copied, text: word });
      expect(cellParagraphTexts(cellNode(editor, 'tableCell'))).toEqual([word]);
      expect(notifyPaste).not.toHaveBeenCalled();
    }
  });

  it('表格里嵌套表格的粘贴保留文字和行内结构，不留下嵌套表格', () => {
    const mounted = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(mounted.dispose);
    const initial = mounted.editor.getJSON();
    mounted.editor.commands.setTextSelection(findCellParagraphPosition(mounted.editor, 'tableCell'));
    dispatchPaste(mounted.editor, {
      html: '<table><tbody><tr><td><table><tbody><tr><td>甲</td><td>乙</td></tr></tbody></table></td></tr></tbody></table>',
    });
    const cell = cellNode(mounted.editor, 'tableCell', 0);
    expect(cellParagraphTexts(cell)).toEqual(['甲\t乙']);
    expect(JSON.stringify(cell.content.toJSON())).not.toContain('"type":"table"');
    expect(mounted.notifyPaste).toHaveBeenCalledOnce();
    mounted.editor.commands.undo();
    expect(mounted.editor.getJSON()).toEqual(initial);

    const picture = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(picture.dispose);
    picture.editor.commands.setTextSelection(findCellParagraphPosition(picture.editor, 'tableCell'));
    dispatchPaste(picture.editor, {
      html: '<ul><li>文字<img src="asset:image" alt="图"></li></ul>',
    });
    expect(JSON.stringify(picture.editor.getJSON())).toContain('"type":"image"');
    expect(JSON.stringify(picture.editor.getJSON())).toContain('asset:image');
  });

  it('带 vscode-editor-data 的粘贴落在格子里按纯文字处理，表格外仍建代码块', () => {
    const inside = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(inside.dispose);
    const initial = inside.editor.getJSON();
    inside.editor.commands.setTextSelection(findCellParagraphPosition(inside.editor, 'tableCell'));
    dispatchPaste(inside.editor, {
      text: 'const x = 1;\nconst y = 2;',
      vscodeEditorData: JSON.stringify({ mode: 'typescript' }),
    });
    const cell = cellNode(inside.editor, 'tableCell', 0);
    expect(cellParagraphTexts(cell)).toEqual(['const x = 1;', 'const y = 2;']);
    expect(JSON.stringify(cell.toJSON())).not.toContain('codeBlock');
    expect(inside.notifyPaste).toHaveBeenCalledOnce();
    inside.editor.commands.undo();
    expect(inside.editor.getJSON()).toEqual(initial);

    const outside = mountTableCellEditor(parseEmbeddedMarkdown('正文'));
    cleanups.push(outside.dispose);
    outside.editor.commands.setTextSelection(findTextPosition(outside.editor, '正文') + 2);
    dispatchPaste(outside.editor, {
      text: 'const x = 1;',
      vscodeEditorData: JSON.stringify({ mode: 'typescript' }),
    });
    expect(JSON.stringify(outside.editor.getJSON())).toContain('"type":"codeBlock"');
    expect(outside.notifyPaste).not.toHaveBeenCalled();
  });

  it('两格表格按网格填入，转换后仍保持网格而不是嵌套表格', () => {
    const normal = mountTableCellEditor(twoTableDocument());
    cleanups.push(normal.dispose);
    const normalInitial = normal.editor.getJSON();
    const sourcePositions = tableBodyCellPositions(normal.editor);
    const sourceSelection = CellSelection.create(normal.editor.state.doc, sourcePositions[0], sourcePositions[1]);
    normal.editor.view.dispatch(normal.editor.state.tr.setSelection(sourceSelection));
    const copied = normal.editor.view.serializeForClipboard(normal.editor.state.selection.content());
    const targetPositions = tableBodyCellPositions(normal.editor).slice(2);
    normal.editor.view.dispatch(
      normal.editor.state.tr.setSelection(
        CellSelection.create(normal.editor.state.doc, targetPositions[0], targetPositions[1]),
      ),
    );
    dispatchPaste(normal.editor, { html: copied.dom.innerHTML, text: copied.text });
    const normalCells = tableBodyCellPositions(normal.editor).slice(2).map(pos => normal.editor.state.doc.nodeAt(pos));
    expect(normalCells.map(cell => cell ? cellParagraphTexts(cell) : [])).toEqual([['来源甲'], ['来源乙']]);
    expect(normal.notifyPaste).not.toHaveBeenCalled();
    normal.editor.commands.undo();
    expect(normal.editor.getJSON()).toEqual(normalInitial);

    const converted = mountTableCellEditor(twoTableDocument(true));
    cleanups.push(converted.dispose);
    const convertedInitial = converted.editor.getJSON();
    const oldSourcePositions = tableBodyCellPositions(converted.editor);
    const oldSelection = CellSelection.create(converted.editor.state.doc, oldSourcePositions[0], oldSourcePositions[1]);
    converted.editor.view.dispatch(converted.editor.state.tr.setSelection(oldSelection));
    const oldCopied = converted.editor.view.serializeForClipboard(converted.editor.state.selection.content());
    const oldTargetPositions = tableBodyCellPositions(converted.editor).slice(2);
    converted.editor.view.dispatch(
      converted.editor.state.tr.setSelection(
        CellSelection.create(converted.editor.state.doc, oldTargetPositions[0], oldTargetPositions[1]),
      ),
    );
    dispatchPaste(converted.editor, { html: oldCopied.dom.innerHTML, text: oldCopied.text });
    const convertedCells = tableBodyCellPositions(converted.editor)
      .slice(2)
      .map(pos => converted.editor.state.doc.nodeAt(pos));
    expect(convertedCells[0] ? cellParagraphTexts(convertedCells[0]) : []).toEqual(['- 旧项']);
    expect(convertedCells[1] ? cellParagraphTexts(convertedCells[1]) : []).toEqual(['const a = 1;', 'const b = 2;']);
    expect(convertedCells.map(cell => cell ? JSON.stringify(cell.content.toJSON()) : []).join('')).not.toContain('bulletList');
    expect(converted.notifyPaste).toHaveBeenCalledOnce();
    converted.editor.commands.undo();
    expect(converted.editor.getJSON()).toEqual(convertedInitial);
  });

  it('表格外粘贴带列表格子的网页表格只转换格子，表格外列表保持原样', () => {
    const mounted = mountTableCellEditor(parseEmbeddedMarkdown('原文'));
    cleanups.push(mounted.dispose);
    const initial = mounted.editor.getJSON();
    mounted.editor.commands.setTextSelection(findTextPosition(mounted.editor, '原文') + 2);
    dispatchPaste(mounted.editor, {
      html: '<p>前缀</p><table><tbody><tr><td><ul><li>项</li></ul></td><td><strong>粗</strong></td></tr></tbody></table><ul><li>外部列表</li></ul>',
    });
    const json = JSON.stringify(mounted.editor.getJSON());
    const table = findFirstNode(mounted.editor, 'table');
    const firstRow = table.firstChild;
    const firstCell = firstRow?.firstChild;
    const secondCell = firstRow?.child(1);
    expect(firstCell ? cellParagraphTexts(firstCell) : []).toEqual(['- 项']);
    expect(JSON.stringify(firstCell?.toJSON())).not.toContain('bulletList');
    expect(secondCell?.textContent).toContain('粗');
    expect(json).toContain('"type":"bulletList"');
    expect(json).toContain('外部列表');
    expect(mounted.notifyPaste).toHaveBeenCalledOnce();
    mounted.editor.commands.undo();
    expect(mounted.editor.getJSON()).toEqual(initial);
  });

  it('表格外粘贴普通列表不变且不提示', () => {
    const mounted = mountTableCellEditor(parseEmbeddedMarkdown('原文'));
    cleanups.push(mounted.dispose);
    const initial = mounted.editor.getJSON();
    mounted.editor.commands.setTextSelection(findTextPosition(mounted.editor, '原文') + 2);
    dispatchPaste(mounted.editor, { html: '<ul><li>一</li><li>二</li></ul>' });
    expect(mounted.editor.getJSON()).not.toEqual(initial);
    expect(JSON.stringify(mounted.editor.getJSON())).toContain('"type":"bulletList"');
    expect(mounted.notifyPaste).not.toHaveBeenCalled();
    expect(mounted.notifyDrop).not.toHaveBeenCalled();
  });

  it('列表拖进格子被拒绝且来源保留，图片照旧可以拖进格子', () => {
    const mounted = mountTableCellEditor(legacyTableCellDocument());
    cleanups.push(mounted.dispose);
    // 用旧文档里的列表单元格内容作为内部拖拽来源，目标落在另一个空表格格子上。
    const cellWithList = cellNode(mounted.editor, 'tableCell', 0);
    const listSource = cellWithList.firstChild;
    if (!listSource) throw new Error('List cell is empty');
    const target = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(target.dispose);
    const targetPos = findCellParagraphPosition(target.editor, 'tableCell');
    target.editor.view.dragging = { slice: sliceFromNode(listSource), move: true };
    const before = target.editor.getJSON();
    const event = dispatchDrop(target.editor, {}, targetPos);
    expect(event.defaultPrevented).toBe(true);
    expect(target.editor.getJSON()).toEqual(before);
    expect(target.notifyDrop).toHaveBeenCalledOnce();
    expect(target.notifyPaste).not.toHaveBeenCalled();

    const imageDrop = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(imageDrop.dispose);
    dispatchDrop(imageDrop.editor, { html: '<img src="asset:drop" alt="落图">' }, findCellParagraphPosition(imageDrop.editor, 'tableCell'));
    expect(JSON.stringify(imageDrop.editor.getJSON())).toContain('asset:drop');
    expect(imageDrop.notifyDrop).not.toHaveBeenCalled();
  });

  it('应用外拖入含列表格子的表格和旧表格整张在表格外移动分别拒绝与放行', () => {
    const external = mountTableCellEditor(parseEmbeddedMarkdown('落点'));
    cleanups.push(external.dispose);
    const before = external.editor.getJSON();
    const event = dispatchDrop(
      external.editor,
      { html: '<table><tbody><tr><td><ul><li>项</li></ul></td></tr></tbody></table>' },
      findTextPosition(external.editor, '落点') + 1,
    );
    expect(event.defaultPrevented).toBe(true);
    expect(external.editor.getJSON()).toEqual(before);
    expect(external.notifyDrop).toHaveBeenCalledOnce();

    const moving = mountTableCellEditor(legacyTableCellDocument());
    cleanups.push(moving.dispose);
    const table = moving.editor.state.doc.child(1);
    moving.editor.view.dragging = { slice: sliceFromNode(table), move: true };
    dispatchDrop(moving.editor, {}, findTextPosition(moving.editor, '后文') + 1);
    expect(moving.notifyDrop).not.toHaveBeenCalled();
    const json = JSON.stringify(moving.editor.getJSON());
    expect(json).toContain('"type":"table"');
    expect(json).toContain('"type":"bulletList"');
    expect(json).toContain('codeBlock');
  });
});
