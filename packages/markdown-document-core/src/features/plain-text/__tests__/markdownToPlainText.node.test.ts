import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { createMarkdownDocumentExtensions, parseMarkdownDocument } from '../../../index';
import { markdownToPlainText } from '../index';

const schema = getSchema(createMarkdownDocumentExtensions());

/** 同一段 Markdown 展开以后看得见的文字。 */
function expandedText(source: string): string {
  const document = schema.nodeFromJSON(parseMarkdownDocument(source));
  return document.textBetween(0, document.content.size, ' ', ' ').replace(/\s+/g, ' ').trim();
}

describe('markdownToPlainText', () => {
  it.each([
    '成本 $5 和 $10 差一倍',
    '`__init__` 和 `a*b*c`',
    '```ts\nconst x = a*b*c; // # not heading\n```',
    '检查 foo_bar_baz 和 max_retry_count，支持 C++ 和 === 运算符',
    '***重要*** 与 **加粗*斜体*** 和 ~~**删除加粗**~~',
    '查看 [**定价页**](https://example.com/pricing) 说明',
    '- [x] 已完成核对\n- 第二项包含 `limit = 60`\n  1. 里面一层',
    '这是**“重要”**内容，以及*（补充）*。',
    '## 核对结果\n> ~~旧值 50~~ 请参考 @Linnya 的说明。\n\n第二段',
    '| 项目 | 次数 |\n| --- | --- |\n| 免费版 | **60** |',
    '**粗体 `code *with* stars` 结尾**',
  ])('收起时的文字与展开后看到的一致：%s', source => {
    expect(markdownToPlainText(source)).toBe(expandedText(source));
  });

  it('公式和正文扩展的写法原样显示；没有可见文字时退回原文', () => {
    expect(markdownToPlainText('公式 $x_1 + y_2$ 与 ==高亮== 成立')).toBe('公式 $x_1 + y_2$ 与 ==高亮== 成立');
    expect(markdownToPlainText('![](https://example.com/a.png)\n')).toBe('![](https://example.com/a.png)');
  });
});
