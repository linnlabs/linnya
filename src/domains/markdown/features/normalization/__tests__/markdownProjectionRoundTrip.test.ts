import { describe, expect, it } from 'vitest';
import { parseMarkdownDocument, serializeMarkdownDocument } from '@linnya/markdown-document-core';
import { importMarkdownToDocJson } from '../importMarkdownToDocJson';
import { flattenMarkdownDocumentBlocks, serializeMarkdownBlocks } from '../../../shared/markdownBlockProjection';
import type { ProseMirrorJsonNode } from '../types';
import { serializeRootBlockToMarkdown } from '../markdownJsonSerializer';
import { importPendingMarkdownRootBlock } from '../../pending-revisions';

const project = (nodes: readonly ProseMirrorJsonNode[]) => serializeMarkdownBlocks(flattenMarkdownDocumentBlocks({ type: 'doc', content: nodes }));
const semantics = (node: ProseMirrorJsonNode): unknown => ({
  type: node.type, text: node.text, marks: node.marks,
  attrs: node.attrs && Object.fromEntries(Object.entries(node.attrs).filter(([key]) => key !== 'id')),
  content: node.content?.map(semantics),
});

describe('Markdown canonical projection round-trip', () => {
  it.each([
    ['paragraph', 'Paragraph with **bold**, $x^2$ and `code`.'],
    ['heading', '## Heading'],
    ['quote', '> quoted\n> second line'],
    ['bullet', '- item'],
    ['ordered', '3) item'],
    ['code', '````text\n```\n# literal heading\n````'],
    ['table', '| A | B |\n| --- | ---: |\n| one | two |'],
    ['horizontal rule', '---'],
    ['formula', '$$\n\\frac{x^2}{y} + 1\n$$'],
    ['image', '![Synthetic](linnya-image://synthetic-image)'],
    ['chart', '```linnya-chart\n{"chartType":"bar","categories":["A"],"series":[{"name":"S","values":[1]}]}\n```'],
  ])('%s 单块序列化后仍经接受/写入共用导入器解析为一个同类型块', async (_name, markdown) => {
    const document = (await importMarkdownToDocJson(markdown)).docJson;
    if (!document) throw new Error('Missing root block');
    for (const root of document.content) {
      const canonical = serializeRootBlockToMarkdown(root);
      const reimported = await importPendingMarkdownRootBlock(canonical);
      expect(reimported?.content?.[0]?.type).toBe(root.content?.[0]?.type);
      expect(reimported && serializeRootBlockToMarkdown(reimported)).toBe(canonical);
    }
  });
  it('keeps ordinary prose readable while retaining literal Markdown and inline code', async () => {
    const markdown = 'Clause 202(c), foo_bar, price > cost and C# all remain prose.\n\n\\# Literal heading\n\n\\*not emphasis\\* and **real emphasis**; literal \\~foo\\~ and \\~\\~bar\\~\\~; `` code ` literal ``.';
    const first = (await importMarkdownToDocJson(markdown)).docJson;
    if (!first) throw new Error('Missing parsed document');
    const output = project(first.content);
    expect(output).toContain('Clause 202(c), foo_bar, price > cost and C#');
    const second = (await importMarkdownToDocJson(output)).docJson;
    expect(second && semantics(second)).toEqual(semantics(first));
    expect(second && project(second.content)).toBe(output);
  });
  it('retains ordered starts, marker choice and table alignment through repeated import', async () => {
    const markdown = '0) zero\n3) three\n4) four\n\nInterruption.\n7. seven\n8. eight\n\n- dash\n+ plus\n* star\n\n| Name | Amount | Center |\n| :--- | ---: | :---: |\n| a | 12 | c |';
    const first = (await importMarkdownToDocJson(markdown)).docJson;
    if (!first) throw new Error('Missing parsed document');
    const output = project(first.content);
    expect(output).toContain('0) zero\n3) three\n4) four');
    expect(output).toContain('4) four');
    expect(output).toContain('7. seven');
    expect(output).toContain('8. eight');
    expect(output).toContain('- dash');
    expect(output).toContain('+ plus');
    expect(output).toContain('* star');
    expect(output).toContain('| :--- | ---: | :---: |');
    const second = (await importMarkdownToDocJson(output)).docJson;
    expect(second && semantics(second)).toEqual(semantics(first));
    expect(second && project(second.content)).toBe(output);
  });

  it('preserves table cells containing escaped pipes across serialize and re-import round-trips', async () => {
    const tableDoc: ProseMirrorJsonNode = {
      type: 'rootBlock',
      attrs: { id: 'root-table-pipes' },
      content: [
        {
          type: 'table',
          attrs: { id: 'table-pipes', blockType: 'table', withHeaderRow: true },
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'h1', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'Col|1' }] }],
                },
                {
                  type: 'tableHeader',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'h2', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'expr|2', marks: [{ type: 'code' }] }] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c1', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'a|b *raw*' }] }],
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c2', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'x|y', marks: [{ type: 'code' }] }] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c3', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'trailing|' }] }],
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c4', blockType: 'tableCellContent' }, content: [] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'left', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c5', blockType: 'tableCellContent' }, content: [] }],
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right', style: null },
                  content: [{ type: 'tableCellContentBlock', attrs: { id: 'c6', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'a\\|b' }, { type: 'text', text: ' ' }, { type: 'text', text: 'c\\|d', marks: [{ type: 'code' }] }] }],
                },
              ],
            },
          ],
        },
      ],
    };

    const canonical = serializeRootBlockToMarkdown(tableDoc);
    const reimported = await importPendingMarkdownRootBlock(canonical);
    if (!reimported) throw new Error('Missing reimported table rootBlock');

    expect(serializeRootBlockToMarkdown(reimported)).toBe(canonical);
    const docRoundTrip = (await importMarkdownToDocJson(canonical)).docJson;
    expect(docRoundTrip?.content.length).toBe(1);
    expect(docRoundTrip?.content[0] && serializeRootBlockToMarkdown(docRoundTrip.content[0])).toBe(canonical);
  });

  it('round-trips inline code combined with links, emphasis, revision marks, and table cells', async () => {
    const link = { type: 'link', attrs: { href: 'https://example.com/api', title: null } };
    const titledLink = { type: 'link', attrs: { href: 'https://example.com/api', title: 'API' } };
    const bold = { type: 'bold' };
    const italic = { type: 'italic' };
    const strike = { type: 'strike' };
    const code = { type: 'code' };
    const revisionMark = { type: 'revisionMark', attrs: { revisionId: 'rev-1', changeType: 'insert', source: 'ai' } };

    const blocks: ProseMirrorJsonNode[] = [
      {
        type: 'rootBlock',
        attrs: { id: 'r-1' },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'b-1', blockType: 'base' },
          content: [
            { type: 'text', text: 'fn()', marks: [code, link] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'docs', marks: [code, titledLink] },
          ],
        }],
      },
      {
        type: 'rootBlock',
        attrs: { id: 'r-2' },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'b-2', blockType: 'base' },
          content: [
            { type: 'text', text: 'boldCode', marks: [bold, code] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'italicCode', marks: [italic, code] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'strikeCode', marks: [strike, code] },
          ],
        }],
      },
      {
        type: 'rootBlock',
        attrs: { id: 'r-3' },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'b-3', blockType: 'base' },
          content: [{ type: 'text', text: 'both', marks: [bold, code, link] }],
        }],
      },
      {
        type: 'rootBlock',
        attrs: { id: 'r-4' },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'b-4', blockType: 'base' },
          content: [
            { type: 'text', text: 'foo', marks: [code] },
            { type: 'text', text: 'bar', marks: [code, revisionMark] },
          ],
        }],
      },
      {
        type: 'rootBlock',
        attrs: { id: 'r-5' },
        content: [{
          type: 'table',
          attrs: { id: 't-1', blockType: 'table', withHeaderRow: true },
          content: [
            {
              type: 'tableRow',
              content: [{
                type: 'tableHeader',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null },
                content: [{ type: 'tableCellContentBlock', attrs: { id: 'h-1', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'API' }] }],
              }],
            },
            {
              type: 'tableRow',
              content: [{
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null },
                content: [{ type: 'tableCellContentBlock', attrs: { id: 'c-1', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'a|b', marks: [code, link] }] }],
              }],
            },
          ],
        }],
      },
    ];

    const exported = blocks.map(block => serializeRootBlockToMarkdown(block));
    expect(exported).toEqual([
      '[`fn()`](https://example.com/api) [`docs`](https://example.com/api "API")',
      '**`boldCode`** *`italicCode`* ~~`strikeCode`~~',
      '[**`both`**](https://example.com/api)',
      '`foobar`',
      '| API |\n| --- |\n| [`a\\|b`](https://example.com/api) |',
    ]);

    for (const markdown of exported) {
      const reimported = await importPendingMarkdownRootBlock(markdown);
      expect(reimported && serializeRootBlockToMarkdown(reimported)).toBe(markdown);
    }

    // 两端 schema（Workspace 与便携文档包）对同一段含链接/强调的行内代码应得到相同的文本与 mark 集合。
    const sharedCases = [
      '[`fn()`](https://example.com/api)',
      '**`boldCode`**',
      '*`italicCode`*',
      '~~`strikeCode`~~',
      '[**`both`**](https://example.com/api)',
    ];
    for (const markdown of sharedCases) {
      const workspaceDoc = (await importMarkdownToDocJson(markdown)).docJson;
      const workspaceText = workspaceDoc?.content[0]?.content?.[0]?.content?.[0];
      const portableJson = parseMarkdownDocument(markdown);
      const portableDoc = portableJson as {
        content: Array<{ content: Array<{ text?: string; marks?: Array<{ type: string; attrs?: Record<string, unknown> }> }> }>;
      };
      const portableText = portableDoc.content[0]?.content?.[0];
      const normalizeMarks = (marks?: ReadonlyArray<{ type: string; attrs?: Record<string, unknown> }>) =>
        (marks ?? [])
          .map(mark => ({
            type: mark.type,
            ...(mark.type === 'link' ? { href: mark.attrs?.href ?? null } : {}),
          }))
          .sort((a, b) => a.type.localeCompare(b.type));
      expect(portableText?.text, markdown).toBe(workspaceText?.text);
      expect(normalizeMarks(portableText?.marks), markdown).toEqual(normalizeMarks(workspaceText?.marks));
      expect(parseMarkdownDocument(serializeMarkdownDocument(portableJson)), markdown).toEqual(portableJson);
    }
  });

  it('round-trips table cells with inline math pipes, link pipes, and document references in backend projection', async () => {
    const tableRoot: ProseMirrorJsonNode = {
      type: 'rootBlock',
      attrs: { id: 'r-math-table' },
      content: [{
        type: 'table',
        attrs: { id: 't-math', blockType: 'table', withHeaderRow: true },
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null }, content: [{ type: 'tableCellContentBlock', attrs: { id: 'mh-1', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'Math' }] }] },
              { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null }, content: [{ type: 'tableCellContentBlock', attrs: { id: 'mh-2', blockType: 'tableCellContent' }, content: [{ type: 'text', text: 'Link' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null },
                content: [{
                  type: 'tableCellContentBlock',
                  attrs: { id: 'mc-1', blockType: 'tableCellContent' },
                  content: [
                    { type: 'inlineLatex', attrs: { id: 'im-1', latexSource: '|x|' } },
                    { type: 'text', text: ' ' },
                    { type: 'inlineLatex', attrs: { id: 'im-2', latexSource: '\\|x\\|' } },
                  ],
                }],
              },
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null, style: null },
                content: [{
                  type: 'tableCellContentBlock',
                  attrs: { id: 'mc-2', blockType: 'tableCellContent' },
                  content: [{
                    type: 'text',
                    text: 'a|b',
                    marks: [{ type: 'link', attrs: { href: 'https://example.com/?x=1|2', title: 'T|1' } }],
                  }],
                }],
              },
            ],
          },
        ],
      }],
    };

    const canonical = serializeRootBlockToMarkdown(tableRoot);
    expect(canonical).toContain('| $\\|x\\|$ $\\\\|x\\\\|$ | [a\\|b](https://example.com/?x=1\\|2 "T\\|1") |');
    const reimported = await importPendingMarkdownRootBlock(canonical);
    expect(reimported && serializeRootBlockToMarkdown(reimported)).toBe(canonical);
    const cell1 = reimported?.content?.[0]?.content?.[1]?.content?.[0]?.content?.[0]?.content ?? [];
    expect(cell1.filter(node => node.type === 'inlineLatex').map(node => node.attrs?.latexSource)).toEqual([
      '|x|',
      '\\|x\\|',
    ]);
  });

  it('keeps edge-position hardBreaks stable on the first round-trip across blocks', async () => {
    const samples = [
      '第一行  \n第二行',
      '前文含空格 <br>后文',
      '<br>',
      '<br> <br>',
      '段落内<br><br>连续换行',
      '### `a` <br> `b`',
      '> 引用尾换行<br>',
      '- 列表项<br>换行',
    ];
    for (const sample of samples) {
      const firstDoc = (await importMarkdownToDocJson(sample)).docJson;
      if (!firstDoc) throw new Error(`Missing doc for ${sample}`);
      const once = project(firstDoc.content);
      const secondDoc = (await importMarkdownToDocJson(once)).docJson;
      if (!secondDoc) throw new Error(`Missing second doc for ${sample}`);
      const twice = project(secondDoc.content);
      expect(twice, sample).toBe(once);
      expect(semantics(secondDoc), sample).toEqual(semantics(firstDoc));
    }
  });

  it('preserves task list bracket prefixes in bullet and ordered lists while keeping paragraph brackets escaped', async () => {
    const markdown = [
      '- [ ] 待办事项',
      '- [x] 已完成事项',
      '- [X] 大写已完成',
      '  - [ ] 嵌套任务与 **重点**',
      '- [ ] 检查 \\[字段\\]',
      '- \\[a\\] 普通方括号',
      '',
      '1. [ ] 编号待办',
      '2) [x] 括号完成',
      '3. [X] 编号大写',
      '',
      '&#91; \\] 普通段落保持转义',
      '',
      '&#91;x\\] 普通段落同样转义',
    ].join('\n');

    const first = (await importMarkdownToDocJson(markdown)).docJson;
    if (!first) throw new Error('Missing parsed task-list document');
    const exported = project(first.content);

    expect(exported).toBe(markdown);

    const second = (await importMarkdownToDocJson(exported)).docJson;
    expect(second && semantics(second)).toEqual(semantics(first));
    expect(second && project(second.content)).toBe(exported);
  });
});
