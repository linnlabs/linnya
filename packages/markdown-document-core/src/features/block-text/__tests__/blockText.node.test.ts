import {
  captureDocumentCommentQuote,
  DOCUMENT_COMMENT_INLINE_ATOM as ATOM,
  locateDocumentCommentQuote,
} from '@app/schemas';
import { describe, expect, it } from 'vitest';
import { workspaceMarkdownSchemaLite, type WorkspaceMarkdownNode } from '../../workspace-schema';
import { readBlockText } from '..';

const text = (value: string, mark?: string): WorkspaceMarkdownNode => ({
  type: 'text', text: value, ...(mark ? { marks: [{ type: mark }] } : {}),
});
const root = (content: WorkspaceMarkdownNode): WorkspaceMarkdownNode => ({
  type: 'rootBlock', attrs: { id: 'root' }, content: [content],
});
const cell = (...content: WorkspaceMarkdownNode[]): WorkspaceMarkdownNode => ({
  type: 'tableCell', content: [{ type: 'tableCellContentBlock', content }],
});

/** 编辑器传 ProseMirror 节点，后端传 JSON，两边取出的文字必须一致。 */
function readBoth(block: WorkspaceMarkdownNode): string | null {
  const fromJson = readBlockText(block);
  expect(readBlockText(workspaceMarkdownSchemaLite.nodeFromJSON(block))).toBe(fromJson);
  return fromJson;
}

describe('根块里可以评论的文字', () => {
  it('文字原样、换行算一位、引用和公式各占一位', () => {
    const block = root({
      type: 'baseBlock',
      content: [
        text('见 '),
        { type: 'documentReference', attrs: { documentId: 'doc', referenceId: 'ref' } },
        text('的'), text('结论', 'bold'),
        { type: 'hardBreak' },
        { type: 'inlineLatex', attrs: { latexSource: 'x^2' } },
        text(' 😀 成立'),
      ],
    });
    const value = readBoth(block);
    expect(value).toBe(`见 ${ATOM}的结论\n${ATOM} 😀 成立`);

    // 从编辑器文字里选中“结论”，后端能按同一份文字找回同一处。
    const start = value!.indexOf('结论');
    const quote = captureDocumentCommentQuote(() => value, { start, end: { block: 0, offset: start + 2 } });
    expect(locateDocumentCommentQuote(() => readBlockText(block), quote))
      .toEqual({ start, end: { block: 0, offset: start + 2 }, intact: true });
  });

  it('表格按单元格逐行连接，空单元格也占一行', () => {
    expect(readBoth(root({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell(text('甲')), cell()] },
        { type: 'tableRow', content: [cell(text('乙')), cell(text('丙'))] },
      ],
    }))).toBe('甲\n\n乙\n丙');
  });

  it('空段落是空文字；代码、HTML、公式和图片没有可选的文字', () => {
    expect(readBoth(root({ type: 'baseBlock' }))).toBe('');
    expect(readBoth(root({ type: 'codeBlock', content: [text('const a = 1')] }))).toBeNull();
    expect(readBoth(root({ type: 'htmlBlock', attrs: { source: '<p>正文</p>' } }))).toBeNull();
    expect(readBoth(root({ type: 'latexBlock', attrs: { latexSource: 'x' } }))).toBeNull();
    expect(readBoth(root({ type: 'imageBlock', attrs: { caption: '题注' } }))).toBeNull();
  });
});
