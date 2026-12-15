import { Schema } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { flattenMarkdownDocumentBlocks, serializeMarkdownBlocks } from 'src/domains/markdown/shared/markdownBlockProjection';
import { workspaceMarkdownSchemaLite } from 'src/domains/markdown';
import { importMarkdownToDocJson } from 'src/domains/markdown/features/normalization/importMarkdownToDocJson';
import { createMarkdownSerializer } from './markdownSerializer';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    rootBlock: {
      group: 'block',
      content: 'baseBlock',
      attrs: { annotations: { default: [] } },
    },
    baseBlock: { group: 'block', content: 'inline*' },
    bibliographyBlock: { group: 'block', atom: true },
    imageBlock: {
      group: 'block',
      atom: true,
      attrs: {
        id: { default: null },
        alt: { default: null },
        width: { default: null },
        height: { default: null },
      },
    },
  },
  marks: {
    link: {
      attrs: {
        href: { default: '' },
        title: { default: null },
      },
    },
  },
});

describe('markdownSerializer', () => {
  it('uses language-neutral default labels when no domain labels are provided', () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.bibliographyBlock.create(),
      schema.nodes.imageBlock.create({ id: 'image-1', width: 320 }),
    ]);

    const markdown = createMarkdownSerializer().serialize(doc);

    expect(markdown).toContain('## References');
    expect(markdown).toContain('![](<linnya-image://image-1>)');
    expect(markdown).not.toMatch(/[\u4e00-\u9fff]/u);
  });

  it('preserves the Workspace Markdown link contract on export', () => {
    const link = schema.marks.link.create({
      href: 'https://example.com/docs',
      title: '示例文档',
    });
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.baseBlock.create(null, [schema.text('链接', [link])]),
    ]);

    expect(createMarkdownSerializer().serialize(doc)).toBe(
      '[链接](https://example.com/docs "示例文档")'
    );
  });

  it('exports document-owned annotations after their root block', () => {
    const annotation = {
      id: 'annotation-1',
      content: '建议补充依据',
      author: 'Reviewer',
      state: 'confirmed',
      createdAt: '2026-09-04T00:00:00.000Z',
      updatedAt: '2026-09-04T00:00:00.000Z',
      resolvedAt: null,
      replies: [],
      meta: { source: 'manual' },
    };
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.rootBlock.create(
        { annotations: [annotation] },
        schema.nodes.baseBlock.create(null, schema.text('正文')),
      ),
    ]);

    const markdown = createMarkdownSerializer().serialize(doc);
    expect(markdown).toContain('正文\n\n<!-- linnya-annotation:v1\n');
    expect(markdown).toContain('"id":"annotation-1"');
  });

  it('exports an invisible Markdown anchor before annotations on an empty text block', () => {
    const annotation = {
      id: 'annotation-1',
      content: 'orphan',
      author: 'User',
      state: 'confirmed',
      createdAt: '2026-09-04T00:00:00.000Z',
      updatedAt: '2026-09-04T00:00:00.000Z',
      resolvedAt: null,
      replies: [],
      meta: { source: 'manual' },
    }
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { annotations: [annotation] },
          content: [{ type: 'baseBlock' }],
        },
      ],
    })

    const markdown = createMarkdownSerializer().serialize(doc)
    expect(markdown).toContain('<!-- linnya-annotation-anchor:v1 empty-block -->')
    expect(markdown).toContain('<!-- linnya-annotation:v1\n')
  })
  it('exports admitted list spacing, zero starts and table alignment through the editor serializer', async () => {
    const markdown = '0) zero\n1) one\n\n2) loose\n  + nested\n\nParagraph.\n\n7. restart\n8. next\n\n| Left | Right |\n| :--- | ---: |\n| a | 12 |';
    const imported = await importMarkdownToDocJson(markdown);
    if (!imported.docJson) throw new Error('Missing imported document');
    const doc = workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson);
    const output = createMarkdownSerializer().serialize(doc);
    const roundTrip = await importMarkdownToDocJson(output);
    expect(serializeMarkdownBlocks(flattenMarkdownDocumentBlocks(roundTrip.docJson))).toBe(markdown);
  });

  it('keeps a list annotation attached while preserving the following tight item and paragraph boundary', async () => {
    const markdown = '- first\n  + nested\n- next\n\nParagraph.\n\n- restarted';
    const imported = await importMarkdownToDocJson(markdown);
    if (!imported.docJson) throw new Error('Missing imported document');
    const annotation = {
      id: 'list-note', content: 'Check this item', author: 'User', state: 'confirmed',
      createdAt: '2026-09-04T00:00:00.000Z', updatedAt: '2026-09-04T00:00:00.000Z',
      resolvedAt: null, replies: [], meta: { source: 'manual' },
    };
    const doc = workspaceMarkdownSchemaLite.nodeFromJSON({
      ...imported.docJson,
      content: imported.docJson.content.map((root, index) => index === 0
        ? { ...root, attrs: { ...root.attrs, annotations: [annotation] } } : root),
    });
    const output = createMarkdownSerializer().serialize(doc);
    const roundTrip = await importMarkdownToDocJson(output);
    expect(serializeMarkdownBlocks(flattenMarkdownDocumentBlocks(roundTrip.docJson, { includeAnnotations: false }))).toBe(markdown);
    expect(roundTrip.docJson?.content[0].attrs?.annotations).toEqual([annotation]);
  });

  it('does not escape characters inside inline code and chooses safe CommonMark backtick fences', async () => {
    const codeMark = workspaceMarkdownSchemaLite.marks.code.create();
    const revMark = workspaceMarkdownSchemaLite.marks.revisionMark.create({
      revisionId: 'rev-1',
      changeType: 'insert',
      source: 'ai',
    });
    const doc = workspaceMarkdownSchemaLite.nodes.doc.create(null, [
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-inline-code' },
        workspaceMarkdownSchemaLite.nodes.baseBlock.create({ id: 'base-inline-code' }, [
          workspaceMarkdownSchemaLite.text('示例 '),
          workspaceMarkdownSchemaLite.text('[@ref] \\ *a_b* ~c~ > |', [codeMark]),
          workspaceMarkdownSchemaLite.text(' 含反引号 '),
          workspaceMarkdownSchemaLite.text('`a`', [codeMark]),
          workspaceMarkdownSchemaLite.text(' 含修订 '),
          workspaceMarkdownSchemaLite.text('[@rev`1]', [codeMark, revMark]),
          workspaceMarkdownSchemaLite.text(' 与正文 [字面]'),
        ]),
      ),
    ]);

    const escapedOutput = createMarkdownSerializer().serialize(doc);
    expect(escapedOutput).toBe(
      '示例 `[@ref] \\ *a_b* ~c~ > |` 含反引号 `` `a` `` 含修订 ``[@rev`1]`` 与正文 \\[字面\\]',
    );

    const unescapedOutput = createMarkdownSerializer({ escapeSpecialChars: false }).serialize(doc);
    expect(unescapedOutput).toBe(
      '示例 `[@ref] \\ *a_b* ~c~ > |` 含反引号 `` `a` `` 含修订 ``[@rev`1]`` 与正文 [字面]',
    );

    // 导出后重新导入必须还原相同的行内代码字面内容。
    const roundTrip = await importMarkdownToDocJson(escapedOutput);
    if (!roundTrip.docJson) throw new Error('Missing round-trip document');
    const roundTripDoc = workspaceMarkdownSchemaLite.nodeFromJSON(roundTrip.docJson);
    const codeSpans: string[] = [];
    roundTripDoc.descendants(node => {
      if (node.isText && node.text && node.marks.some(mark => mark.type.name === 'code')) {
        codeSpans.push(node.text);
      }
    });
    expect(codeSpans).toEqual(['[@ref] \\ *a_b* ~c~ > |', '`a`', '[@rev`1]']);
  });

  it('keeps code blocks, link URLs, math, and table inline code unescaped', async () => {
    const codeMark = workspaceMarkdownSchemaLite.marks.code.create();
    const linkMark = workspaceMarkdownSchemaLite.marks.link.create({
      href: 'https://example.com/a_b/doc(1)?q=[test]&k=a*b',
      title: '示例 "标题"',
    });
    const doc = workspaceMarkdownSchemaLite.nodes.doc.create(null, [
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-code' },
        workspaceMarkdownSchemaLite.nodes.codeBlock.create(
          { id: 'code-1', language: 'md' },
          workspaceMarkdownSchemaLite.text('```ts\nconst a = [1, 2]\n```'),
        ),
      ),
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-code-tilde' },
        workspaceMarkdownSchemaLite.nodes.codeBlock.create(
          { id: 'code-2', language: 'a`b' },
          workspaceMarkdownSchemaLite.text('~~~raw~~~'),
        ),
      ),
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-link-math' },
        workspaceMarkdownSchemaLite.nodes.baseBlock.create({ id: 'base-lm' }, [
          workspaceMarkdownSchemaLite.text('查看链接', [linkMark]),
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.nodes.inlineLatex.create({ id: 'il-1', latexSource: 'a_1 + b[0]' }),
        ]),
      ),
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-latex' },
        workspaceMarkdownSchemaLite.nodes.latexBlock.create({ id: 'lb-1', latexSource: '\\frac{a_1}{b[0]}' }),
      ),
      workspaceMarkdownSchemaLite.nodes.rootBlock.create(
        { id: 'root-table' },
        workspaceMarkdownSchemaLite.nodes.table.create({ id: 'tbl-1' }, [
          workspaceMarkdownSchemaLite.nodes.tableRow.create(null, [
            workspaceMarkdownSchemaLite.nodes.tableHeader.create(null, [
              workspaceMarkdownSchemaLite.nodes.tableCellContentBlock.create({ id: 'cell-h' }, [
                workspaceMarkdownSchemaLite.text('示例'),
              ]),
            ]),
          ]),
          workspaceMarkdownSchemaLite.nodes.tableRow.create(null, [
            workspaceMarkdownSchemaLite.nodes.tableCell.create(null, [
              workspaceMarkdownSchemaLite.nodes.tableCellContentBlock.create({ id: 'cell-b' }, [
                workspaceMarkdownSchemaLite.text('[@ref]', [codeMark]),
              ]),
            ]),
          ]),
        ]),
      ),
    ]);

    const output = createMarkdownSerializer().serialize(doc);
    expect(output).toContain('````md\n```ts\nconst a = [1, 2]\n```\n````');
    expect(output).toContain('~~~~a`b\n~~~raw~~~\n~~~~');
    expect(output).toContain('[查看链接](https://example.com/a_b/doc\\(1\\)?q=[test]&k=a*b "示例 \\"标题\\"")');
    expect(output).toContain('$a_1 + b[0]$');
    expect(output).toContain('$$\n\\frac{a_1}{b[0]}\n$$');
    expect(output).toContain('| `[@ref]` |');
  });

  it('restores literal text after export and re-import, including line starts and literal HTML', async () => {
    const schema = workspaceMarkdownSchemaLite.nodes;
    const text = (value: string) => workspaceMarkdownSchemaLite.text(value);
    const paragraphs = [
      '价格 (a_b) 3*4 *强调* #1 [x] snake_case 约~ 100 > 50 | C:\\dir',
      '# 不是标题', '- 不是列表', '+ 不是列表', '1. 不是编号', '> 不是引用', '<b>标签</b> 与 &amp; 实体',
    ];
    const doc = schema.doc.create(null, [
      ...paragraphs.map((value, index) => schema.rootBlock.create(
        { id: `root-p${index}` }, schema.baseBlock.create({ id: `base-p${index}` }, text(value)),
      )),
      schema.rootBlock.create({ id: 'root-h' }, schema.headingBlock.create({ id: 'head-1', level: 2 }, text('1. 背景'))),
    ]);

    const markdown = createMarkdownSerializer().serialize(doc);
    expect(markdown).toContain('## 1. 背景');
    const imported = await importMarkdownToDocJson(markdown);
    if (!imported.docJson) throw new Error('Missing round-trip document');
    const blocks: string[] = [];
    workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson).descendants(node => {
      if (node.isTextblock) blocks.push(`${node.type.name}:${node.textContent}`);
    });
    expect(blocks).toEqual([
      ...paragraphs.map(value => `baseBlock:${value}`),
      'headingBlock:1. 背景',
    ]);
  });

  it('keeps table columns intact when a cell contains pipes', () => {
    const schema = workspaceMarkdownSchemaLite.nodes;
    const codeMark = workspaceMarkdownSchemaLite.marks.code.create();
    const cell = (id: string, ...content: ReturnType<typeof workspaceMarkdownSchemaLite.text>[]) =>
      schema.tableCell.create(null, schema.tableCellContentBlock.create({ id }, content));
    const doc = schema.doc.create(null, schema.rootBlock.create({ id: 'root-t' }, schema.table.create({ id: 'table-1' },
      schema.tableRow.create(null, [
        cell('c1', workspaceMarkdownSchemaLite.text('a|b 或 '), workspaceMarkdownSchemaLite.text('x|y', [codeMark])),
        cell('c2', workspaceMarkdownSchemaLite.text('-5')),
      ]),
    )));
    // GFM 里行内代码中的竖线同样是列分隔符；给人看的纯文本也要保住列数。
    for (const escapeSpecialChars of [true, false]) {
      expect(createMarkdownSerializer({ escapeSpecialChars }).serialize(doc)).toContain('| a\\|b 或 `x\\|y` | -5 |');
    }
  });

  it('round-trips table cells containing pipes in plain text, inline code, trailing pipes and empty cells', async () => {
    const schema = workspaceMarkdownSchemaLite.nodes;
    const codeMark = workspaceMarkdownSchemaLite.marks.code.create();
    const header = (id: string, ...content: ReturnType<typeof workspaceMarkdownSchemaLite.text>[]) =>
      schema.tableHeader.create(null, schema.tableCellContentBlock.create({ id }, content));
    const cell = (id: string, ...content: ReturnType<typeof workspaceMarkdownSchemaLite.text>[]) =>
      schema.tableCell.create(null, schema.tableCellContentBlock.create({ id }, content));
    const doc = schema.doc.create(null, schema.rootBlock.create({ id: 'root-t-rt' }, schema.table.create({ id: 'table-rt' }, [
      schema.tableRow.create(null, [
        header('h1', workspaceMarkdownSchemaLite.text('A|B')),
        header('h2', workspaceMarkdownSchemaLite.text('code|col', [codeMark])),
      ]),
      schema.tableRow.create(null, [
        cell('c1', workspaceMarkdownSchemaLite.text('普通 a|b 与 *字面*')),
        cell('c2', workspaceMarkdownSchemaLite.text('foo | bar', [codeMark])),
      ]),
      schema.tableRow.create(null, [
        cell('c3', workspaceMarkdownSchemaLite.text('行尾竖线|')),
        cell('c4'),
      ]),
      schema.tableRow.create(null, [
        cell('c5'),
        cell('c6', workspaceMarkdownSchemaLite.text('a\\|b 与 '), workspaceMarkdownSchemaLite.text('x\\|y', [codeMark])),
      ]),
    ])));

    const markdown = createMarkdownSerializer().serialize(doc);
    const imported = await importMarkdownToDocJson(markdown);
    if (!imported.docJson) throw new Error('Missing round-trip table document');

    const parsedDoc = workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson);
    const readRows = (root: typeof doc) => {
      const rows: Array<Array<Array<{ text: string; marks: string[] }>>> = [];
      root.descendants(node => {
        if (node.type.name !== 'tableRow') return;
        const rowCells: Array<Array<{ text: string; marks: string[] }>> = [];
        node.forEach(tableCell => {
          const runs: Array<{ text: string; marks: string[] }> = [];
          tableCell.descendants(inner => {
            if (!inner.isText || !inner.text) return;
            const marks = inner.marks.map(mark => mark.type.name);
            const previous = runs[runs.length - 1];
            if (previous && previous.marks.join(',') === marks.join(',')) {
              previous.text += inner.text;
            } else {
              runs.push({ text: inner.text, marks });
            }
          });
          rowCells.push(runs);
        });
        rows.push(rowCells);
      });
      return rows;
    };

    expect(readRows(parsedDoc)).toEqual(readRows(doc));
  });

  it('orders inline code innermost across export, re-import, and re-export without changing schema mark order', async () => {
    const { bold, italic, strike, code, link, revisionMark } = workspaceMarkdownSchemaLite.marks;
    const { doc, rootBlock, baseBlock, table, tableRow, tableHeader, tableCell, tableCellContentBlock } =
      workspaceMarkdownSchemaLite.nodes;
    const href = 'https://example.com/docs';
    const linkMark = link.create({ href });
    const titledLinkMark = link.create({ href, title: '参考' });
    const codeMark = code.create();
    const boldMark = bold.create();
    const italicMark = italic.create();
    const strikeMark = strike.create();
    const revMark = revisionMark.create({ revisionId: 'rev-1', changeType: 'insert', source: 'ai' });

    const codeLinkText = workspaceMarkdownSchemaLite.text('fn()', [codeMark, linkMark]);
    // 不改动 schema 的 mark 注册顺序：code 在 ProseMirror 节点里仍排在 link 之前。
    expect(codeLinkText.marks.map(mark => mark.type.name)).toEqual(['code', 'link']);

    const document = doc.createChecked(null, [
      rootBlock.createChecked(
        { id: 'r-code-link' },
        baseBlock.createChecked({ id: 'b-code-link' }, [
          codeLinkText,
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.text('api', [codeMark, titledLinkMark]),
        ]),
      ),
      rootBlock.createChecked(
        { id: 'r-code-emphasis' },
        baseBlock.createChecked({ id: 'b-code-emphasis' }, [
          workspaceMarkdownSchemaLite.text('boldCode', [boldMark, codeMark]),
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.text(' pad ', [boldMark, codeMark]),
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.text('italicCode', [italicMark, codeMark]),
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.text('strikeCode', [strikeMark, codeMark]),
        ]),
      ),
      rootBlock.createChecked(
        { id: 'r-code-link-bold' },
        baseBlock.createChecked({ id: 'b-code-link-bold' }, [
          workspaceMarkdownSchemaLite.text('both', [boldMark, codeMark, linkMark]),
        ]),
      ),
      rootBlock.createChecked(
        { id: 'r-code-revision' },
        baseBlock.createChecked({ id: 'b-code-revision' }, [
          workspaceMarkdownSchemaLite.text('foo', [codeMark]),
          workspaceMarkdownSchemaLite.text('bar', [codeMark, revMark]),
          workspaceMarkdownSchemaLite.text(' '),
          workspaceMarkdownSchemaLite.text('revLink', [codeMark, linkMark, revMark]),
        ]),
      ),
      rootBlock.createChecked(
        { id: 'r-table-code-link' },
        table.createChecked({ id: 't-code-link' }, [
          tableRow.createChecked(null, [
            tableHeader.createChecked(null, tableCellContentBlock.createChecked({ id: 'th-1' }, [
              workspaceMarkdownSchemaLite.text('API'),
            ])),
            tableHeader.createChecked(null, tableCellContentBlock.createChecked({ id: 'th-2' }, [
              workspaceMarkdownSchemaLite.text('Pipe'),
            ])),
          ]),
          tableRow.createChecked(null, [
            tableCell.createChecked(null, tableCellContentBlock.createChecked({ id: 'td-1' }, [
              workspaceMarkdownSchemaLite.text('read()', [codeMark, linkMark]),
            ])),
            tableCell.createChecked(null, tableCellContentBlock.createChecked({ id: 'td-2' }, [
              workspaceMarkdownSchemaLite.text('a|b', [boldMark, codeMark, linkMark]),
            ])),
          ]),
        ]),
      ),
    ]);

    const firstExport = createMarkdownSerializer().serialize(document);
    expect(firstExport).toContain('[`fn()`](https://example.com/docs) [`api`](https://example.com/docs "参考")');
    expect(firstExport).toContain('**`boldCode`** **`  pad  `** *`italicCode`* ~~`strikeCode`~~');
    expect(firstExport).toContain('[**`both`**](https://example.com/docs)');
    expect(firstExport).toContain('`foobar` [`revLink`](https://example.com/docs)');
    expect(firstExport).toContain('| [`read()`](https://example.com/docs) | [**`a\\|b`**](https://example.com/docs) |');

    const reimported = await importMarkdownToDocJson(firstExport);
    if (!reimported.docJson) throw new Error('Missing reimported document');
    const secondDoc = workspaceMarkdownSchemaLite.nodeFromJSON(reimported.docJson);
    const secondExport = createMarkdownSerializer().serialize(secondDoc);
    expect(secondExport).toBe(firstExport);
  });
});
