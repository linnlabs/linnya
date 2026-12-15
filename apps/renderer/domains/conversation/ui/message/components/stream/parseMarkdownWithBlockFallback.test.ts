import { describe, expect, it, vi } from 'vitest';
import { getMarkdown, parseMarkdownToStructure, type ParsedNode } from 'stream-markdown-parser';

import { parseMarkdownWithBlockFallback } from './parseMarkdownWithBlockFallback';

const md = getMarkdown('block-fallback-test');

/** 模拟解析器在某一块上抛错：含 `BOOM` 的块抛错，其余照常解析。 */
function parseFailingOn(markdown: string, isLastBlock: boolean): ParsedNode[] {
  if (markdown.includes('BOOM')) throw new TypeError('boom');
  return parseMarkdownToStructure(markdown, md, { requireClosingStrong: !isLastBlock });
}

describe('parseMarkdownWithBlockFallback', () => {
  it('keeps every other block rendered and shows only the failing block as written', () => {
    const onFailure = vi.fn();
    const source = '第一段 **粗体**\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n出错 BOOM 的 [链接](https://e.com)\n第二行\n\n- 列表项';

    const nodes = parseMarkdownWithBlockFallback(source, parseFailingOn, onFailure);

    expect(nodes.map(node => node.type)).toEqual(['paragraph', 'code_block', 'paragraph', 'list']);
    // 代码块内的空行不切块，代码保持完整。
    expect(nodes[1]).toMatchObject({ code: 'const a = 1\n\nconst b = 2\n' });
    // 出错的块按原文逐行显示，不丢字、不解析链接。
    expect(nodes[2]).toMatchObject({
      children: [
        { type: 'text', content: '出错 BOOM 的 [链接](https://e.com)' },
        { type: 'hardbreak' },
        { type: 'text', content: '第二行' },
      ],
    });
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ failedBlocks: 1, totalBlocks: 4 }));
  });

  it('parses the whole message once when nothing fails', () => {
    const parse = vi.fn((markdown: string) => parseMarkdownToStructure(markdown, md, { requireClosingStrong: true }));
    const onFailure = vi.fn();

    parseMarkdownWithBlockFallback('一段\n\n两段', parse, onFailure);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(onFailure).not.toHaveBeenCalled();
  });
});
