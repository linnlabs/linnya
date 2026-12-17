// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JsonValueSchema } from '@app/schemas';
import { createEmbeddedMarkdownEditor, parseEmbeddedMarkdown, serializeEmbeddedMarkdown } from '..';
import {
  findCellParagraphPosition,
  findTextPosition,
  legacyTableCellDocument,
  mountTableCellEditor,
  tableWithEmptyBodyCell,
  typeText,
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

function pressShortcut(
  editor: Editor,
  shortcut: { readonly key: string; readonly altKey?: boolean; readonly shiftKey?: boolean },
): KeyboardEvent {
  const isMac = /Mac/.test(navigator.platform);
  const event = new KeyboardEvent('keydown', {
    key: shortcut.key,
    code: shortcut.key.length === 1 && /\d/.test(shortcut.key)
      ? `Digit${shortcut.key}`
      : `Key${shortcut.key.toUpperCase()}`,
    bubbles: true,
    cancelable: true,
    ctrlKey: !isMac,
    metaKey: isMac,
    altKey: shortcut.altKey ?? false,
    shiftKey: shortcut.shiftKey ?? false,
  });
  editor.view.dom.dispatchEvent(event);
  return event;
}

const blockInputCases: ReadonlyArray<{
  readonly input: string;
  readonly expectedType: string;
}> = [
  { input: '- ', expectedType: 'bulletList' },
  { input: '* ', expectedType: 'bulletList' },
  { input: '1. ', expectedType: 'orderedList' },
  { input: '[ ] ', expectedType: 'taskList' },
  ...[1, 2, 3, 4, 5, 6].map(level => ({
    input: `${'#'.repeat(level)} `,
    expectedType: 'heading',
  })),
  { input: '> ', expectedType: 'blockquote' },
  { input: '``` ', expectedType: 'codeBlock' },
  { input: '~~~ ', expectedType: 'codeBlock' },
  { input: '---', expectedType: 'horizontalRule' },
  { input: '$$$x$$$', expectedType: 'blockMath' },
];

describe('embedded Markdown table-cell block editing', () => {
  it('格子和表头里逐字符输入行首标记保持为段落原文，表格外照旧生成对应块', () => {
    const mount = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(mount.dispose);

    const cellTypes: readonly ('tableHeader' | 'tableCell')[] = ['tableHeader', 'tableCell'];
    for (const cellType of cellTypes) {
      for (const { input } of blockInputCases) {
        const mounted = mountTableCellEditor(tableWithEmptyBodyCell());
        cleanups.push(mounted.dispose);
        const position = findCellParagraphPosition(mounted.editor, cellType, 0);
        mounted.editor.commands.setTextSelection(position);
        typeText(mounted.editor.view, input);

        const cell = cellNode(mounted.editor, cellType, 0);
        expect(cell.childCount, `${cellType} ${JSON.stringify(input)}`).toBe(1);
        expect(cell.firstChild?.type.name).toBe('paragraph');
        expect(cell.textContent).toBe(input);
      }
    }

    for (const { input, expectedType } of blockInputCases) {
      const mounted = mountTableCellEditor(parseEmbeddedMarkdown(''));
      cleanups.push(mounted.dispose);
      mounted.editor.commands.setTextSelection(1);
      typeText(mounted.editor.view, input);
      const types: string[] = [];
      mounted.editor.state.doc.forEach(node => { types.push(node.type.name); });
      expect(types, JSON.stringify(input)).toContain(expectedType);
    }
  });

  it('行内加粗、行内代码和行内公式在格子里照旧生效', () => {
    const bold = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(bold.dispose);
    bold.editor.commands.setTextSelection(findCellParagraphPosition(bold.editor, 'tableCell'));
    typeText(bold.editor.view, '**粗体**');
    const boldCell = cellNode(bold.editor, 'tableCell', 0);
    expect(boldCell.textContent).toBe('粗体');
    expect(boldCell.firstChild?.firstChild?.marks.some(mark => mark.type.name === 'bold')).toBe(true);

    const code = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(code.dispose);
    code.editor.commands.setTextSelection(findCellParagraphPosition(code.editor, 'tableCell'));
    typeText(code.editor.view, '`代码`');
    const codeCell = cellNode(code.editor, 'tableCell', 0);
    expect(codeCell.textContent).toBe('代码');
    expect(codeCell.firstChild?.firstChild?.marks.some(mark => mark.type.name === 'code')).toBe(true);

    const math = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(math.dispose);
    math.editor.commands.setTextSelection(findCellParagraphPosition(math.editor, 'tableCell'));
    typeText(math.editor.view, '$$x$$');
    const mathParagraph = cellNode(math.editor, 'tableCell', 0).firstChild;
    expect(mathParagraph?.childCount).toBe(1);
    expect(mathParagraph?.firstChild?.type.name).toBe('inlineMath');
    expect(mathParagraph?.firstChild?.attrs.latex).toBe('x');
  });

  it('每个块级快捷键在格子和表头里都不改变文档', () => {
    const shortcuts = [
      ...[1, 2, 3, 4, 5, 6].map(level => ({ key: String(level), altKey: true })),
      { key: '7', shiftKey: true },
      { key: '8', shiftKey: true },
      { key: '9', shiftKey: true },
      { key: 'c', altKey: true },
      { key: 'b', shiftKey: true },
    ];
    const cellTypes: readonly ('tableHeader' | 'tableCell')[] = ['tableHeader', 'tableCell'];
    for (const cellType of cellTypes) {
      for (const shortcut of shortcuts) {
        const mounted = mountTableCellEditor(tableWithEmptyBodyCell());
        cleanups.push(mounted.dispose);
        mounted.editor.commands.setTextSelection(findCellParagraphPosition(mounted.editor, cellType, 0));
        const before = mounted.editor.getJSON();
        const event = pressShortcut(mounted.editor, shortcut);
        expect(event.defaultPrevented, `${cellType} ${JSON.stringify(shortcut)}`).toBe(true);
        expect(mounted.editor.getJSON(), `${cellType} ${JSON.stringify(shortcut)}`).toEqual(before);
      }
    }
  });

  it('全选跨过整张表时标题和代码块快捷键不改写格子，列表和引用照旧', () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '前' }] },
        {
          type: 'table',
          content: [{
            type: 'tableRow',
            content: [{
              type: 'tableCell',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '格' }] }],
            }],
          }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: '后' }] },
      ],
    };
    for (const shortcut of [{ key: '1', altKey: true }, { key: 'c', altKey: true }]) {
      const mounted = mountTableCellEditor(content);
      cleanups.push(mounted.dispose);
      mounted.editor.commands.selectAll();
      const before = mounted.editor.getJSON();
      pressShortcut(mounted.editor, shortcut);
      expect(mounted.editor.getJSON()).toEqual(before);
    }

    const quote = mountTableCellEditor(content);
    cleanups.push(quote.dispose);
    quote.editor.commands.selectAll();
    pressShortcut(quote.editor, { key: 'b', shiftKey: true });
    expect(JSON.stringify(quote.editor.getJSON())).toContain('blockquote');

    const list = mountTableCellEditor(content);
    cleanups.push(list.dispose);
    list.editor.commands.selectAll();
    pressShortcut(list.editor, { key: '8', shiftKey: true });
    expect(JSON.stringify(list.editor.getJSON())).toContain('bulletList');
    expect(JSON.stringify(cellNode(list.editor, 'tableCell', 0).toJSON())).not.toContain('bulletList');
  });

  it('旧格子里的列表和代码块可用快捷键取消格式，其余编辑键保持可用', () => {
    const list = mountTableCellEditor(legacyTableCellDocument());
    cleanups.push(list.dispose);
    list.editor.commands.setTextSelection(findTextPosition(list.editor, '旧列表') + 1);
    pressShortcut(list.editor, { key: '8', shiftKey: true });
    const listCell = cellNode(list.editor, 'tableCell', 0);
    expect(listCell.childCount).toBeGreaterThan(0);
    expect(listCell.textContent).toContain('旧列表');
    expect(JSON.stringify(listCell.toJSON())).not.toContain('bulletList');

    const code = mountTableCellEditor(legacyTableCellDocument());
    cleanups.push(code.dispose);
    code.editor.commands.setTextSelection(findTextPosition(code.editor, 'const a') + 3);
    pressShortcut(code.editor, { key: 'c', altKey: true });
    const codeCell = cellNode(code.editor, 'tableCell', 1);
    expect(codeCell.textContent).toContain('const a = 1;');
    expect(JSON.stringify(codeCell.toJSON())).not.toContain('codeBlock');
  });

  it('打开旧格子正文不改内容也不触发更新，改表格外文字后旧格子 JSON 不变', () => {
    const content = legacyTableCellDocument();
    const element = document.createElement('div');
    document.body.append(element);
    const onUpdate = vi.fn();
    const handle = createEmbeddedMarkdownEditor({
      element,
      label: '正文',
      content,
      onUpdate,
    });
    cleanups.push(() => { handle.destroy(); element.remove(); });
    expect(onUpdate).not.toHaveBeenCalled();
    const opened = JSON.stringify(handle.readContent());
    expect(opened).toContain('旧列表');
    expect(opened).toContain('codeBlock');
    expect(opened).toContain('const a = 1;');

    const mounted = mountTableCellEditor(content);
    cleanups.push(mounted.dispose);
    const before = JSON.stringify(cellNode(mounted.editor, 'tableCell', 0).toJSON()) +
      JSON.stringify(cellNode(mounted.editor, 'tableCell', 1).toJSON());
    mounted.editor.commands.setTextSelection(findTextPosition(mounted.editor, '前文') + 2);
    typeText(mounted.editor.view, '字');
    expect(mounted.editor.state.doc.textContent).toContain('前文字');
    const after = JSON.stringify(cellNode(mounted.editor, 'tableCell', 0).toJSON()) +
      JSON.stringify(cellNode(mounted.editor, 'tableCell', 1).toJSON());
    expect(after).toBe(before);
  });

  it('转换后的正文经 Markdown 往返，格子仍只有段落和图片', () => {
    const mounted = mountTableCellEditor(tableWithEmptyBodyCell());
    cleanups.push(mounted.dispose);
    mounted.editor.commands.setTextSelection(findCellParagraphPosition(mounted.editor, 'tableCell'));
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const values = new Map([
      ['text/html', '<ul><li>文字<img src="asset:image" alt="图"></li></ul>'],
      ['text/plain', ''],
    ]);
    Object.defineProperty(event, 'clipboardData', {
      configurable: true,
      value: { getData: (type: string) => values.get(type) ?? '', types: [...values.keys()], files: [] },
    });
    mounted.editor.view.dom.dispatchEvent(event);
    const json = JsonValueSchema.parse(mounted.editor.getJSON());
    const markdown = serializeEmbeddedMarkdown(json);
    const reparsed = parseEmbeddedMarkdown(markdown);
    const reparsedEditor = mountTableCellEditor(reparsed);
    cleanups.push(reparsedEditor.dispose);
    const cell = cellNode(reparsedEditor.editor, 'tableCell', 0);
    expect(cell.childCount).toBeGreaterThan(0);
    cell.forEach(block => {
      expect(['paragraph', 'image']).toContain(block.type.name);
    });
    expect(markdown).toContain('asset:image');
  });
});
