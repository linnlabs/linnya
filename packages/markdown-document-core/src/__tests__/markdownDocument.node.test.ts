import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@app/schemas';
import { assertPortableMarkdownDocument, parseMarkdownDocument, serializeMarkdownDocument } from '../index';

function isJsonObject(value: JsonValue): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('portable Markdown document conversion', () => {
  it.each(['前<img-card src="x">后', '前<a-card href="x">字</a>后', '前<strong-tag>字</strong>后'])(
    '保留与图片、链接或样式同前缀的标签原文 %s', markdown => {
      expect(parseMarkdownDocument(markdown)).toEqual({
        type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: markdown }] }],
      });
    },
  );

  it('无 DOM 的 Node 中保留标题、列表、行内格式和代码围栏', () => {
    expect(typeof globalThis.document).toBe('undefined');
    const markdown = '## 标题\n\n正文 **重点** 与 [链接](https://example.com)\n\n- 第一项\n- 第二项\n\n```ts\nconst value = 1\n```';
    const content = parseMarkdownDocument(markdown);
    const rendered = serializeMarkdownDocument(content);
    expect(rendered).toContain('## 标题');
    expect(rendered).toContain('**重点**');
    expect(rendered).toContain('[链接](https://example.com)');
    expect(rendered).toContain('```ts');
    expect(parseMarkdownDocument(rendered)).toEqual(content);
  });

  it('定位到后续段落中损坏的行内样式，修正后可重新读取', () => {
    const italic = { type: 'italic', attrs: { unexpected: true } };
    const marks: JsonValue[] = [{ type: 'bold' }, italic];
    const doc: JsonValue = { type: 'doc', content: [
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: '前' }, { type: 'text', text: '后', marks }] },
    ] };
    expect(() => assertPortableMarkdownDocument(doc))
      .toThrow('doc.content[1].content[1].marks[1] 的 mark "italic" 包含未知属性 "unexpected"');
    marks.pop();
    expect(() => assertPortableMarkdownDocument(doc)).not.toThrow();
  });

  it('正文转 Markdown 不静默丢掉未知属性或未解析的文档身份', () => {
    expect(() => serializeMarkdownDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { impossible: true } }] })).toThrow('未知属性');
    expect(() => serializeMarkdownDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'documentReference', attrs: { documentId: 'doc', referenceId: 'ref' } }] }] })).toThrow('document_reference_projection_required');
  });
});

it('无 DOM 地保留全部正式行内样式、颜色和两种数学节点', () => {
  expect(typeof globalThis.document).toBe('undefined');
  const content = parseMarkdownDocument('++下划线++ ~下标~ ^上标^ ==高亮== [textStyle color="#C00"]**红字**[/textStyle] [highlight color="yellow"]有色高亮[/highlight] $E=mc^2$\n\n$$\n\\frac{a}{b}\n$$');
  const rendered = serializeMarkdownDocument(content);
  expect(rendered).toContain('++下划线++'); expect(rendered).toContain('~下标~'); expect(rendered).toContain('^上标^');
  expect(rendered).toContain('$E=mc^2$'); expect(rendered).toContain('$$\n\\frac{a}{b}\n$$');
  expect(parseMarkdownDocument(rendered)).toEqual(content);
});

it('拒绝错误公式/颜色类型和未开放的字体字号属性', () => {
  const doc = (content: import('@app/schemas').JsonValue) => ({ type: 'doc', content: [{ type: 'paragraph', content: [content] }] });
  expect(() => serializeMarkdownDocument(doc({ type: 'inlineMath', attrs: { latex: { unsafe: true } } }))).toThrow();
  expect(() => serializeMarkdownDocument(doc({ type: 'text', text: '字', marks: [{ type: 'highlight', attrs: { color: { unsafe: true } } }] }))).toThrow();
  expect(() => serializeMarkdownDocument(doc({ type: 'text', text: '字', marks: [{ type: 'textStyle', attrs: { fontSize: '99px' } }] }))).toThrow('未知属性');
});

it('公式中的转义美元符号以及空/换行行内公式可逆', () => {
  const content = parseMarkdownDocument('$\\text{\\$5}$\n\n$$\n\\text{\\$5}\n$$');
  expect(parseMarkdownDocument(serializeMarkdownDocument(content))).toEqual(content);
  const special: import('@app/schemas').JsonValue = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '' } }, { type: 'inlineMath', attrs: { latex: 'a\nb' } }] }] };
  expect(parseMarkdownDocument(serializeMarkdownDocument(special))).toEqual(special);
});

it('Backend 严格入口使用同一 schema，拒绝不合法内容表达式和空引用身份', () => {
  expect(() => assertPortableMarkdownDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'heading', attrs: { level: 2 } }] }] })).toThrow();
  expect(() => assertPortableMarkdownDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'documentReference', attrs: { documentId: '', referenceId: null } }] }] })).toThrow();
  expect(() => assertPortableMarkdownDocument(parseMarkdownDocument('Valid **document**'))).not.toThrow();
});

it('clearing Markdown preserves a valid canonical document through serialization without a DOM', () => {
  for (const input of ['', ' \n\t\n']) {
    const content = parseMarkdownDocument(input);
    expect(() => assertPortableMarkdownDocument(content)).not.toThrow();
    expect(serializeMarkdownDocument(content)).toBe('');
    expect(parseMarkdownDocument(serializeMarkdownDocument(content))).toEqual(content);
  }
});

it('round-trips inline code nested inside links, emphasis marks, and table cells while rejecting duplicate code marks', () => {
  const cases = [
    { markdown: '[`foo`](https://example.com)', expectedMarks: ['code', 'link'] },
    { markdown: '**`foo`**', expectedMarks: ['bold', 'code'] },
    { markdown: '*`foo`*', expectedMarks: ['code', 'italic'] },
    { markdown: '~~`foo`~~', expectedMarks: ['code', 'strike'] },
    { markdown: '[**`foo`**](https://example.com)', expectedMarks: ['bold', 'code', 'link'] },
    { markdown: '**a`x`b**', expectedMarks: null },
  ];

  for (const { markdown, expectedMarks } of cases) {
    const parsed = parseMarkdownDocument(markdown);
    expect(() => assertPortableMarkdownDocument(parsed)).not.toThrow();
    if (expectedMarks) {
      const paragraph = (parsed as { content: Array<{ content: Array<{ marks?: Array<{ type: string }> }> }> }).content[0];
      const markTypes = (paragraph.content[0]?.marks ?? []).map(mark => mark.type).sort();
      expect(markTypes, markdown).toEqual(expectedMarks);
    }
    const serialized = serializeMarkdownDocument(parsed);
    expect(parseMarkdownDocument(serialized), markdown).toEqual(parsed);
    expect(serializeMarkdownDocument(parseMarkdownDocument(serialized)), markdown).toBe(serialized);
  }

  const tableMarkdown = '| API |\n| --- |\n| [`read()`](https://example.com) |';
  const parsedTable = parseMarkdownDocument(tableMarkdown);
  const serializedTable = serializeMarkdownDocument(parsedTable);
  expect(serializedTable).toContain('[`read()`](https://example.com)');
  expect(parseMarkdownDocument(serializedTable)).toEqual(parsedTable);

  expect(() => assertPortableMarkdownDocument({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text: 'dup', marks: [{ type: 'code' }, { type: 'code' }] }],
    }],
  })).toThrow('Invalid collection of marks');
});

it('escapes pipes in portable table cells across text, code, links, math, images, and document references', async () => {
  const { MarkdownManager } = await import('@tiptap/markdown');
  const { DocumentReferenceNode, createMarkdownDocumentExtensions } = await import('../index');
  const { createIsolatedMarked } = await import('../functions/createIsolatedMarked');

  const doc: import('@app/schemas').JsonValue = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A|B' }] }] },
              { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Math' }] }] },
              { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Inline' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'a|b 与 c\\|d 与 ' },
                    { type: 'text', text: 'x|y', marks: [{ type: 'code' }] },
                  ],
                }],
              },
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{
                  type: 'paragraph',
                  content: [
                    { type: 'inlineMath', attrs: { latex: '|x|' } },
                    { type: 'text', text: ' ' },
                    { type: 'inlineMath', attrs: { latex: 'a || b' } },
                    { type: 'text', text: ' ' },
                    { type: 'inlineMath', attrs: { latex: '\\|x\\|' } },
                  ],
                }],
              },
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'p|q',
                      marks: [{
                        type: 'link',
                        attrs: {
                          href: 'https://example.com/?k=1|2',
                          target: '_blank',
                          rel: 'noopener noreferrer nofollow',
                          class: null,
                          title: null,
                        },
                      }],
                    },
                    { type: 'text', text: ' ' },
                    { type: 'text', text: 'h|i', marks: [{ type: 'highlight', attrs: { color: null } }] },
                  ],
                }],
              },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'u|v', marks: [{ type: 'underline' }] }] }] },
              { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '行尾|' }] }] },
              { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'OK' }] }] },
            ],
          },
        ],
      },
    ],
  };

  const exported = serializeMarkdownDocument(doc);
  // 普通行内公式用 GFM `\|` 写出，含 `\|` 范数的公式用显式 shortcode 保真，不拆列。
  expect(exported).toContain('A\\|B');
  expect(exported).toContain('a\\|b 与 c\\\\\\|d 与 `x\\|y`');
  expect(exported).toContain('$\\|x\\|$ $a \\|\\| b$ [inlineMath latex="%5C%7Cx%5C%7C"]');
  expect(exported).toContain('[p\\|q](https://example.com/?k=1\\|2) ==h\\|i==');
  expect(exported).toContain('++u\\|v++');
  expect(exported).toContain('行尾\\|');

  const reparsed = parseMarkdownDocument(exported);
  expect(reparsed).toEqual(doc);
  expect(serializeMarkdownDocument(reparsed)).toBe(exported);

  // 单元格内包含图片时，alt 与 title 中的竖线必须转义，且写出后再读回与再次写出保持一致。
  const imageTableDoc: import('@app/schemas').JsonValue = {
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [{
                type: 'image',
                attrs: { src: 'asset:header-img', alt: '表头图', title: null, width: null, height: null, assetId: null, linkHref: null, linkTitle: null },
              }],
            },
            {
              type: 'tableHeader',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Note' }] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [{
                type: 'image',
                attrs: { src: 'asset:img-1', alt: '图 A | B', title: '说明 | 1', width: null, height: null, assetId: null, linkHref: null, linkTitle: null },
              }],
            },
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '单元格1' }] },
                {
                  type: 'image',
                  attrs: { src: 'asset:img-2', alt: '', title: null, width: null, height: null, assetId: null, linkHref: null, linkTitle: null },
                },
              ],
            },
          ],
        },
      ],
    }],
  };
  const imageTableExported = serializeMarkdownDocument(imageTableDoc);
  expect(imageTableExported).toContain('![表头图](asset:header-img)');
  expect(imageTableExported).toContain('![图 A \\| B](asset:img-1 "说明 \\| 1")');
  expect(imageTableExported).toContain('单元格1<br>![](asset:img-2)');
  const imageTableReparsed = parseMarkdownDocument(imageTableExported);
  expect(imageTableReparsed).toEqual(imageTableDoc);
  expect(serializeMarkdownDocument(imageTableReparsed)).toBe(imageTableExported);

  // 宿主覆写 documentReference.renderMarkdown 输出含竖线的文档链接时，单元格同样自动转义。
  const HostDocRef = DocumentReferenceNode.extend({
    renderMarkdown: () => '[Q1 | Q2 规划](workspace:/docs/plan.md)',
  });
  const manager = new MarkdownManager({
    extensions: createMarkdownDocumentExtensions([HostDocRef]),
    marked: createIsolatedMarked(),
  });
  const refExported = manager.serialize({
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ref' }] }] },
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Status' }] }] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'documentReference', attrs: { documentId: 'd1', referenceId: 'r1', blockId: null } }] }] },
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'OK' }] }] },
          ],
        },
      ],
    }],
  });
  expect(refExported).toContain('[Q1 \\| Q2 规划](workspace:/docs/plan.md)');
  const parsedRefTable = parseMarkdownDocument(refExported) as {
    content: Array<{ content: Array<{ content: Array<{ content: Array<{ content?: Array<{ text?: string }> }> }> }> }>;
  };
  expect(parsedRefTable.content[0].content[1].content).toHaveLength(2);
  expect(parsedRefTable.content[0].content[1].content[0].content[0].content?.[0]?.text).toBe('Q1 | Q2 规划');
});

it('round-trips table cells with inline-mixed images, linked images, multi-paragraphs, and literal <br> without DOMParser', () => {
  // Agent 或外部 Markdown 在同一单元格里同行混排文字与图片、或多张图片、或链接包裹图片时，读回不报错且再次往返稳定。
  const mixedMarkdown = [
    '| 图文 | 多图 | 链接图 |',
    '| :--- | :---: | ---: |',
    '| 前文 ![图1](asset:img-1) 后文 | ![甲](asset:a) ![乙](asset:b) | [![点击](asset:link-img) 说明](https://example.com) |',
  ].join('\n');
  const mixedParsed = parseMarkdownDocument(mixedMarkdown);
  const mixedSerialized = serializeMarkdownDocument(mixedParsed);
  expect(mixedSerialized).toContain('前文<br>![图1](asset:img-1)<br>后文');
  expect(mixedSerialized).toContain('![甲](asset:a)<br>![乙](asset:b)');
  expect(mixedSerialized).toContain('[![点击](asset:link-img)](https://example.com)<br>[说明](https://example.com)');
  expect(parseMarkdownDocument(mixedSerialized)).toEqual(mixedParsed);
  expect(serializeMarkdownDocument(parseMarkdownDocument(mixedSerialized))).toBe(mixedSerialized);

  // 多段落、空段、带格式的 <br> 与字面文本 `<br>` 在无 DOM 环境里准确区分且无损往返。
  const multiParagraphDoc: import('@app/schemas').JsonValue = {
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '多段' }] }] },
            { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '字面标签' }] }] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left' },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '第一段', marks: [{ type: 'bold' }] }] },
                { type: 'paragraph' },
                { type: 'paragraph', content: [{ type: 'text', text: '第三段' }] },
              ],
            },
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '用 <br> 换行' }] }],
            },
          ],
        },
      ],
    }],
  };
  const multiExported = serializeMarkdownDocument(multiParagraphDoc);
  expect(multiExported).toContain('**第一段**<br><br>第三段');
  expect(multiExported).toContain('用 &lt;br&gt; 换行');
  expect(parseMarkdownDocument(multiExported)).toEqual(multiParagraphDoc);
  expect(serializeMarkdownDocument(parseMarkdownDocument(multiExported))).toBe(multiExported);

  // 单元格内行内格式包裹的 <br> 在 Node 与 DOM 下统一解析为 hardBreak，不落成字面 "<br>"。
  const nestedBrParsed = parseMarkdownDocument('| 样式 |\n| --- |\n| **粗体<br>换行** |');
  expect(nestedBrParsed).toEqual({
    type: 'doc',
    content: [{
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '样式' }] }] }] },
        {
          type: 'tableRow',
          content: [{
            type: 'tableCell',
            attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
            content: [{
              type: 'paragraph',
              content: [
                { type: 'text', text: '粗体', marks: [{ type: 'bold' }] },
                { type: 'hardBreak' },
                { type: 'text', text: '换行', marks: [{ type: 'bold' }] },
              ],
            }],
          }],
        },
      ],
    }],
  });
});

it('按写法与所在位置矩阵稳定往返全部图片形态，并保留链接、标题语义与旧 JSON 兼容', () => {
  const forms: ReadonlyArray<{
    readonly name: string;
    readonly markdown: string;
    readonly images: number;
    readonly linkedImages: number;
    readonly texts: readonly string[];
  }> = [
    { name: '单图', markdown: '![图示](https://example.com/a.png)', images: 1, linkedImages: 0, texts: [] },
    { name: '文后接图', markdown: '说明 ![图示](https://example.com/a.png)', images: 1, linkedImages: 0, texts: ['说明'] },
    { name: '图后接文', markdown: '![图示](https://example.com/a.png) 说明', images: 1, linkedImages: 0, texts: ['说明'] },
    { name: '前后夹图', markdown: '前文 ![图示](https://example.com/a.png) 后文', images: 1, linkedImages: 0, texts: ['前文', '后文'] },
    { name: '带链接徽章', markdown: '[![徽章](https://example.com/b.svg)](https://example.com/ci)', images: 1, linkedImages: 1, texts: [] },
    { name: '带图题与链题', markdown: '[![徽章](https://example.com/b.svg "图题")](https://example.com/ci "链题")', images: 1, linkedImages: 1, texts: [] },
    { name: '连续多徽章', markdown: '[![甲](https://example.com/1.svg)](https://example.com/a) [![乙](https://example.com/2.svg)](https://example.com/b)', images: 2, linkedImages: 2, texts: [] },
    { name: '链接内图文混排', markdown: '[![徽章](https://example.com/b.svg) 查看](https://example.com/ci)', images: 1, linkedImages: 1, texts: ['查看'] },
    { name: '行内 HTML 图片', markdown: '文字 <img src="https://example.com/h.png" alt="内联图" title="图注"> 结尾', images: 1, linkedImages: 0, texts: ['文字', '结尾'] },
    { name: '行内 HTML 链接图片', markdown: '文字 <a href="https://example.com/ci" title="链注"><img src="https://example.com/h.png" alt="内联徽章"></a> 结尾', images: 1, linkedImages: 1, texts: ['文字', '结尾'] },
  ];

  const locations: ReadonlyArray<{ readonly name: string; readonly wrap: (body: string) => string }> = [
    { name: '段落', wrap: body => body },
    { name: '标题', wrap: body => `## ${body}` },
    { name: '无序列表', wrap: body => `- ${body}` },
    { name: '有序列表', wrap: body => `1. ${body}` },
    { name: '任务列表', wrap: body => `- [x] ${body}` },
    { name: '引用', wrap: body => `> ${body}` },
    { name: '表格表体', wrap: body => `| 列 |\n| --- |\n| ${body} |` },
    { name: '表格表头', wrap: body => `| ${body} |\n| --- |\n| OK |` },
    { name: '引用内无序列表', wrap: body => `> - ${body}` },
    { name: '引用内标题', wrap: body => `> ## ${body}` },
    { name: '引用内任务列表', wrap: body => `> - [x] ${body}` },
    { name: '嵌套无序列表', wrap: body => `- 外层\n  - ${body}` },
    { name: '嵌套任务列表', wrap: body => `- [ ] 外层\n  - [x] ${body}` },
    { name: '列表内引用', wrap: body => `- 外层\n  > ${body}` },
  ];

  const collectNodes = (value: unknown, predicate: (node: Record<string, unknown>) => boolean): Record<string, unknown>[] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const node = value as Record<string, unknown>;
    const found = predicate(node) ? [node] : [];
    const children = Array.isArray(node.content) ? node.content : [];
    return [...found, ...children.flatMap(child => collectNodes(child, predicate))];
  };

  for (const location of locations) {
    for (const form of forms) {
      const label = `${location.name} × ${form.name}`;
      const markdown = location.wrap(form.markdown);
      const parsed = parseMarkdownDocument(markdown);
      const images = collectNodes(parsed, node => node.type === 'image');
      expect(images, label).toHaveLength(form.images);
      const linked = images.filter(img => {
        const attrs = img.attrs as Record<string, unknown> | undefined;
        return typeof attrs?.linkHref === 'string' && attrs.linkHref.length > 0;
      });
      expect(linked, label).toHaveLength(form.linkedImages);
      const allText = collectNodes(parsed, node => node.type === 'text')
        .map(node => String(node.text ?? ''))
        .join(' ');
      for (const expectedText of form.texts) {
        expect(allText, label).toContain(expectedText);
      }
      if (location.name === '标题' && form.texts.length > 0) {
        const headings = collectNodes(parsed, node => node.type === 'heading');
        expect(headings.length, label).toBeGreaterThan(0);
        for (const heading of headings) {
          expect((heading.attrs as Record<string, unknown> | undefined)?.level, label).toBe(2);
        }
      }

      const serialized = serializeMarkdownDocument(parsed);
      expect(parseMarkdownDocument(serialized), label).toEqual(parsed);
      expect(serializeMarkdownDocument(parseMarkdownDocument(serialized)), label).toBe(serialized);
    }
  }

  // 旧文档 JSON 未携带 linkHref / linkTitle 时仍合法；类型非法时拒绝。
  expect(() => assertPortableMarkdownDocument({
    type: 'doc',
    content: [{ type: 'image', attrs: { src: 'asset:legacy', alt: '旧图', title: null, width: null, height: null, assetId: 'legacy' } }],
  })).not.toThrow();
  expect(() => assertPortableMarkdownDocument({
    type: 'doc',
    content: [{ type: 'image', attrs: { src: 'asset:bad', linkHref: 123 } }],
  })).toThrow();
});

it('同类强调互相嵌套时只留一层，非法实体按原文保留，整篇仍能打开并稳定往返', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['_外 *内* 外_', '*外 内 外*'],
    ['**外 __内__ 外**', '**外 内 外**'],
    ['~~外 ~~内~~ 外~~', '~~外 内 外~~'],
    // 中间隔着链接或另一种强调时同样成立。
    ['_前 [文 *内*](https://example.com) 后_', '*前 [文 内](https://example.com) 后*'],
    ['_前 **粗 *内* 粗** 后_', '*前 **粗 内 粗** 后*'],
    ['| 列 |\n| --- |\n| _外 *内* 外_ |', '| *外 内 外* |'],
    ['字 <img src="https://example.com/a.png" alt="&#99999999;&#x41;"> 尾', '![&#99999999;A](https://example.com/a.png)'],
  ];
  for (const [source, expected] of cases) {
    const exported = serializeMarkdownDocument(parseMarkdownDocument(source));
    expect(exported, source).toContain(expected);
    expect(serializeMarkdownDocument(parseMarkdownDocument(exported)), source).toBe(exported);
  }
});

it('按位置与写法矩阵验证代码块、列表、行内代码与自定义语法无损且多次读写完全稳定', async () => {
  const { Marked } = await import('marked');
  const standardMarked = new Marked({ gfm: true });
  const F = '```';
  const F4 = '````';

  const collectRawText = (node: JsonValue): string => {
    if (typeof node === 'string') return node;
    if (!isJsonObject(node)) return '';
    const content = Array.isArray(node.content) ? node.content : [];
    return (typeof node.text === 'string' ? node.text : '') + content.map(collectRawText).join('\n');
  };
  const collectCodeBlocks = (node: JsonValue): string[] => {
    if (!isJsonObject(node)) return [];
    const content = Array.isArray(node.content) ? node.content : [];
    return [
      ...(node.type === 'codeBlock' ? [collectRawText(node)] : []),
      ...content.flatMap(collectCodeBlocks),
    ];
  };
  const collectMarkedCodes = (tokens: ReadonlyArray<Record<string, unknown>>): string[] =>
    tokens.flatMap(token => {
      if (token.type === 'code' && typeof token.text === 'string' && token.text.trim()) return [token.text];
      const childTokens = Array.isArray(token.tokens) ? (token.tokens as Record<string, unknown>[]) : [];
      const items = Array.isArray(token.items) ? (token.items as Record<string, unknown>[]) : [];
      return [...collectMarkedCodes(childTokens), ...collectMarkedCodes(items)];
    });
  const indentLines = (text: string, indent: string) =>
    text.split('\n').map(line => (line.length > 0 ? `${indent}${line}` : '')).join('\n');

  const forms: ReadonlyArray<{ readonly name: string; readonly block: string; readonly mustKeep: readonly string[] }> = [
    { name: '标准围栏代码块', block: `${F}sh\ngit pull\n  two\n${F}`, mustKeep: ['git pull\n  two'] },
    { name: '缩进2格围栏代码块', block: `  ${F}json\n  {"ok": true}\n  ${F}`, mustKeep: ['{"ok": true}'] },
    { name: '嵌套三反引号代码块', block: `${F4}md\n${F}ts\nconst x = 1\n${F}\n${F4}`, mustKeep: ['```ts\nconst x = 1\n```'] },
    { name: '含空行代码块', block: `${F}js\nconst a = 1;\n\nconst b = 2;\n${F}`, mustKeep: ['const a = 1;\n\nconst b = 2;'] },
    { name: '含美元与反引号行内代码', block: '正文与 `$$`、`` `code` ``、```` ```fence ```` 说明', mustKeep: ['$$', '`code`', '```fence'] },
    { name: '运算符与版本符正文', block: '状态 loading===true 且 autoClosed!==true，Visual C++ 与 `C++`，Node@^12.0.0 || ^14.0.0，$merge and $patch', mustKeep: ['loading===true', 'autoClosed!==true', 'Visual C++', 'Node@^12.0.0 || ^14.0.0', '$merge and $patch'] },
    { name: '多行续行与第二段', block: '第一行说明\n续行内容\n\n第二段文字', mustKeep: ['第一行说明', '续行内容', '第二段文字'] },
    { name: 'HTML块后接代码块', block: `<details>\n  <summary>展开</summary>\n\n${F}js\nmatch("a", "b"); // [0, 1]\n${F}\n\n</details>`, mustKeep: ['match("a", "b"); // [0, 1]'] },
  ];

  const locations: ReadonlyArray<{ readonly name: string; readonly wrap: (block: string) => string }> = [
    { name: '顶层', wrap: block => block },
    { name: '无序列表', wrap: block => `- 项\n${indentLines(block, '  ')}` },
    { name: '有序列表个位', wrap: block => `1. 步骤\n${indentLines(block, '   ')}` },
    { name: '有序列表两位', wrap: block => `10. 步骤\n${indentLines(block, '    ')}` },
    { name: '有序下无序子项', wrap: block => `1. 外层\n   - 内层\n${indentLines(block, '     ')}` },
    { name: '任务项', wrap: block => `- [ ] 待办\n${indentLines(block, '  ')}` },
    { name: '引用块', wrap: block => block.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n') },
  ];

  const assertLosslessAndStable = (label: string, source: string, mustKeep: readonly string[] = []) => {
    const doc = parseMarkdownDocument(source);
    expect(() => assertPortableMarkdownDocument(doc), label).not.toThrow();
    const rawText = collectRawText(doc);
    const codeBlocks = collectCodeBlocks(doc);
    // 通用断言 1：对照 marked 标准分词，源文中的每个代码块原文（含缩进）都不丢不变。
    for (const expectedCode of collectMarkedCodes(standardMarked.lexer(source) as Record<string, unknown>[])) {
      expect(codeBlocks, `${label}: 丢失或改写代码块 ${JSON.stringify(expectedCode)}`).toContain(expectedCode);
    }
    for (const snippet of mustKeep) {
      expect(rawText, `${label}: 丢失片段 ${snippet}`).toContain(snippet);
    }
    // 通用断言 2：连续 4 轮读写严格收敛于第一次写出，不出现缩进或空格累积漂移。
    const s1 = serializeMarkdownDocument(doc);
    expect(parseMarkdownDocument(s1), `${label}: 二次解析结果漂移`).toEqual(doc);
    let cur = s1;
    for (let round = 0; round < 3; round += 1) {
      cur = serializeMarkdownDocument(parseMarkdownDocument(cur));
      expect(cur, `${label}: 第 ${round + 2} 次写出漂移`).toBe(s1);
    }
  };

  for (const location of locations) {
    for (const form of forms) {
      assertLosslessAndStable(`${location.name} × ${form.name}`, location.wrap(form.block), form.mustKeep);
    }
  }

  // 从真实文档归纳的额外边界写法
  const extraCases: ReadonlyArray<readonly [string, string, readonly string[]]> = [
    ['顶层1格缩进围栏', ` ${F}js\n const a = 1;\n ${F}`, ['const a = 1;']],
    ['圆点项4格缩进围栏', `- 说明\n    ${F}\n    { "id": 1 }\n    ${F}`, ['{ "id": 1 }']],
    ['制表符缩进围栏', `* 项\n\n\t${F}js\n\tparseFromString(x)\n\t${F}`, ['parseFromString(x)']],
    ['行内代码含$$不劈段', 'The default delimiters are `$...$` and `$$...$$` for display math, e.g. `\\(...\\)` and `\\[...\\]`.', ['$...$', '$$...$$', '\\(...\\)', '\\[...\\]']],
    ['相邻加粗行内代码不粘连', '- `static `**`from`**`(?union<[T], RopeSequence<T>>) → RopeSequence<T>`', ['static ', 'from', '(?union<[T], RopeSequence<T>>)']],
    ['混排任务与普通列表', '- [ ] 任务一\n- 普通项\n- [x] 任务二', ['任务一', '普通项', '任务二']],
    ['宽松任务列表', '- [ ] 第一项\n\n- [x] 第二项', ['第一项', '第二项']],
    ['有序列表内勾选文字保留', '1. [x] 编号内勾选文字', ['[x]', '编号内勾选文字']],
    ['相邻表格不叠加空行', '| A |\n| --- |\n| 1 |\n\n| B |\n| --- |\n| 2 |', ['A', 'B']],
    ['多行Setext标题', '第一行标题\n第二行标题\n---', ['第一行标题', '第二行标题']],
    ['行内成对HTML与图片', '由 <b><a href="https://example.com">组织</a></b> 与 <sup>**作者 [甲](https://example.com/a)**</sup> 及 <picture><img src="https://example.com/logo.svg" alt="徽标"></picture> 提供', ['组织', '作者', '甲']],
    ['表格内跨br链接图片与下标', '| <a href="https://example.com/u"><img src="https://example.com/u.png" alt="头像"><br><sub><b>昵称</b></sub></a> |\n| --- |\n| OK |', ['昵称', 'OK']],
    ['合法行内样式与公式保留', '++下划线++ ==高亮== ~下标~ H~2~O ^上标^ ^two words^ $E=mc^2$ $\\text{\\$5}$\n\n$$\n\\frac{a}{b}\n$$', ['下划线', '高亮', '下标', '上标', 'two words']],
  ];
  for (const [label, source, mustKeep] of extraCases) {
    assertLosslessAndStable(label, source, mustKeep);
  }
});

it('编辑器创建的下划线、高亮、上下标与行内公式在各容器内写出再读回后格式不丢失，安全场景仍保持短写法', () => {
  type InlineNode = {
    type: string;
    text?: string;
    attrs?: Record<string, JsonValue>;
    marks?: Array<{ type: string; attrs?: Record<string, JsonValue> }>;
  };
  const text = (value: string, ...markNames: string[]): InlineNode => ({
    type: 'text',
    text: value,
    ...(markNames.length > 0
      ? {
          marks: markNames.map(type =>
            type === 'highlight' ? { type, attrs: { color: null } } : { type },
          ),
        }
      : {}),
  });
  const math = (latex: string): InlineNode => ({ type: 'inlineMath', attrs: { latex } });

  const inlineCases: ReadonlyArray<{
    readonly name: string;
    readonly content: readonly InlineNode[];
    readonly expectShorthand?: string;
  }> = [
    { name: '中文强调', content: [text('前'), text('注意：', 'bold'), text('请')], expectShorthand: '**注意：**' },
    { name: '表情后紧接强调代码', content: [text('🙂'), text('code', 'bold', 'code'), text('后')], expectShorthand: '**`code`**' },
    { name: '英文标点与粗体', content: [text('foo'), text('bar:', 'bold'), text('baz')] },
    { name: '英文词中斜体', content: [text('foo'), text('“中文”', 'italic'), text('bar')] },
    { name: '删除线与百分号', content: [text('100'), text('%', 'strike'), text('增长')] },
    { name: '英文词中粗体代码', content: [text('foo'), text('code', 'bold', 'code'), text('bar')] },
    { name: '粗斜体内含标点', content: [text('foo'), text('bar:', 'bold', 'italic'), text('baz')] },
    { name: '粗斜体末尾含星号', content: [text('前'), text('字*', 'bold', 'italic'), text('后')], expectShorthand: '***字\\****' },
    { name: '粗体与删除线紧邻', content: [text('前'), text('x:', 'bold'), text(':y', 'strike'), text('后')] },
    { name: '下划线英文词内', content: [text('foo'), text('bar', 'underline'), text('baz')] },
    { name: '下划线英文词尾', content: [text('foo'), text('bar', 'underline')] },
    { name: '下划线数字后', content: [text('10'), text('2', 'underline'), text('3')] },
    { name: '下划线中文短写法', content: [text('前文'), text('标记', 'underline'), text('后文')], expectShorthand: '++标记++' },
    { name: '下划线含C++代码', content: [text('看'), text('C++', 'code', 'underline'), text('处')] },
    { name: '高亮内容带等号', content: [text('看 '), text('a=b', 'highlight'), text(' 处')] },
    { name: '高亮中文短写法', content: [text('前文'), text('标记', 'highlight'), text('后文')], expectShorthand: '==标记==' },
    { name: '上标含空格后接字母', content: [text('x '), text('a b', 'superscript'), text('c')] },
    { name: '下标含空格后接字母不误成删除线', content: [text('x '), text('a b', 'subscript'), text('c')] },
    { name: '删除线紧邻下标', content: [text('甲', 'strike'), text('乙', 'subscript')] },
    { name: '公式后接字母', content: [text('第 '), math('n'), text('th 项')] },
    { name: '公式后接数字', content: [math('x'), text('2 次')] },
    { name: '两个公式相邻', content: [math('a'), math('b')] },
    { name: '公式首尾空格', content: [text('看 '), math(' a '), text(' 处')] },
    { name: '公式前是美元号', content: [text('价 $'), math('a'), text(' 处')] },
    { name: '公式常规短写法', content: [text('第'), math('n'), text('项')], expectShorthand: '$n$' },
  ];

  const normalizeInline = (nodes: readonly InlineNode[]) =>
    nodes.map(node => [
      node.type,
      node.text ?? node.attrs?.latex ?? null,
      (node.marks ?? []).map(mark => mark.type).sort(),
    ]);

  const containers: ReadonlyArray<{
    readonly name: string;
    readonly build: (content: readonly InlineNode[]) => JsonValue;
    readonly extractInline: (doc: Record<string, unknown>) => readonly InlineNode[];
  }> = [
    {
      name: '段落',
      build: content => ({ type: 'doc', content: [{ type: 'paragraph', content: [...content] }] }),
      extractInline: doc =>
        (((doc.content as Array<Record<string, unknown>>)?.[0]?.content as InlineNode[]) ?? []),
    },
    {
      name: '标题',
      build: content => ({
        type: 'doc',
        content: [{ type: 'heading', attrs: { level: 2 }, content: [...content] }],
      }),
      extractInline: doc =>
        (((doc.content as Array<Record<string, unknown>>)?.[0]?.content as InlineNode[]) ?? []),
    },
    {
      name: '表格单元格',
      build: content => ({
        type: 'doc',
        content: [
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [text('列')] }] }],
              },
              {
                type: 'tableRow',
                content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [...content] }] }],
              },
            ],
          },
        ],
      }),
      extractInline: doc => {
        const table = (doc.content as Array<Record<string, unknown>>)[0];
        const row = (table.content as Array<Record<string, unknown>>)[1];
        const cell = (row.content as Array<Record<string, unknown>>)[0];
        const paragraph = (cell.content as Array<Record<string, unknown>>)[0];
        return (paragraph.content as InlineNode[]) ?? [];
      },
    },
    {
      name: '列表项',
      build: content => ({
        type: 'doc',
        content: [
          {
            type: 'bulletList',
            content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [...content] }] }],
          },
        ],
      }),
      extractInline: doc => {
        const list = (doc.content as Array<Record<string, unknown>>)[0];
        const item = (list.content as Array<Record<string, unknown>>)[0];
        const paragraph = (item.content as Array<Record<string, unknown>>)[0];
        return (paragraph.content as InlineNode[]) ?? [];
      },
    },
    {
      name: '任务项',
      build: content => ({
        type: 'doc',
        content: [
          {
            type: 'taskList',
            content: [
              {
                type: 'taskItem',
                attrs: { checked: true },
                content: [{ type: 'paragraph', content: [...content] }],
              },
            ],
          },
        ],
      }),
      extractInline: doc => {
        const list = (doc.content as Array<Record<string, unknown>>)[0];
        const item = (list.content as Array<Record<string, unknown>>)[0];
        const paragraph = (item.content as Array<Record<string, unknown>>)[0];
        return (paragraph.content as InlineNode[]) ?? [];
      },
    },
  ];

  for (const container of containers) {
    for (const item of inlineCases) {
      const label = `${container.name} × ${item.name}`;
      const doc = container.build(item.content);
      const md1 = serializeMarkdownDocument(doc);
      if (item.expectShorthand) {
        expect(md1, `${label}: 应保持短写法`).toContain(item.expectShorthand);
      }
      const reparsed = parseMarkdownDocument(md1);
      if (!isJsonObject(reparsed)) throw new Error('expected a JSON document object');
      expect(normalizeInline(container.extractInline(reparsed)), `${label}: ${md1}`).toEqual(
        normalizeInline(item.content),
      );
      expect(serializeMarkdownDocument(reparsed), `${label}: 二次写出应完全稳定`).toBe(md1);
    }
  }

  // 读取边界不得回退放宽：以下正文中的符号组合必须继续保持纯文本。
  const plainSources = [
    'Install Visual C++ and `Desktop development with C++` first.',
    'Check a === b !== c in code docs.',
    'Use $merge and $patch safely.',
    'Supports ^12.0.0 || ^14.0.0 versions.',
  ];
  for (const source of plainSources) {
    const parsed = parseMarkdownDocument(source);
    const json = JSON.stringify(parsed);
    expect(json, source).not.toMatch(/"type":"(underline|highlight|superscript|subscript|inlineMath)"/);
    expect(serializeMarkdownDocument(parsed), source).toBe(source);
  }
});

it('不从 1 开始的编号列表紧跟段落或引用块时补空行写出，读回仍是有序列表而非普通文字', () => {
  const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const ol = (start: number, text: string) => ({
    type: 'orderedList',
    attrs: { start, type: null },
    content: [{ type: 'listItem', content: [para(text)] }],
  });

  const cases: ReadonlyArray<{
    readonly name: string;
    readonly doc: JsonValue;
    readonly expectedMarkdown: string;
  }> = [
    {
      name: '无序列表项内段落后接非 1 编号列表',
      doc: {
        type: 'doc',
        content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [para('甲'), ol(10, '乙')] }] }],
      },
      expectedMarkdown: '- 甲\n\n  10. 乙',
    },
    {
      name: '任务项内段落后接非 1 编号列表',
      doc: {
        type: 'doc',
        content: [
          {
            type: 'taskList',
            content: [{ type: 'taskItem', attrs: { checked: false }, content: [para('甲'), ol(10, '乙')] }],
          },
        ],
      },
      expectedMarkdown: '- [ ] 甲\n\n  10. 乙',
    },
    {
      name: '引用块内段落后接非 1 编号列表',
      doc: {
        type: 'doc',
        content: [{ type: 'blockquote', content: [para('甲'), ol(10, '乙')] }],
      },
      expectedMarkdown: '> 甲\n>\n> 10. 乙',
    },
    {
      name: '列表项内引用块后接非 1 编号列表不被吸入引用',
      doc: {
        type: 'doc',
        content: [
          {
            type: 'orderedList',
            attrs: { start: 4, type: null },
            content: [
              {
                type: 'listItem',
                content: [para('甲'), { type: 'blockquote', content: [para('第二段')] }, ol(10, '乙')],
              },
            ],
          },
        ],
      },
      expectedMarkdown: '4. 甲\n   > 第二段\n\n   10. 乙',
    },
    {
      name: '引用块内嵌套列表项的段落后接非 1 编号列表',
      doc: {
        type: 'doc',
        content: [
          {
            type: 'blockquote',
            content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [para('甲'), ol(3, '乙')] }] }],
          },
        ],
      },
      expectedMarkdown: '> - 甲\n>\n>   3. 乙',
    },
  ];

  for (const item of cases) {
    const md = serializeMarkdownDocument(item.doc);
    expect(md, item.name).toBe(item.expectedMarkdown);
    const reparsed = parseMarkdownDocument(md);
    expect(reparsed, item.name).toEqual(item.doc);
    expect(serializeMarkdownDocument(reparsed), `${item.name}: 二次写出应稳定`).toBe(md);
  }
});
