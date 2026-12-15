import { describe, expect, it } from 'vitest';
import { assertPortableMarkdownDocument, parseMarkdownDocument, serializeMarkdownDocument } from '../index';

describe('portable Markdown document conversion', () => {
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
