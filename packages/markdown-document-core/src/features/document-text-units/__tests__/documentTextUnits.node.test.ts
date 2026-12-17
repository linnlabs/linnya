import { describe, expect, it } from 'vitest';
import { workspaceMarkdownSchemaLite } from '../../workspace-schema';
import { countDocumentTextUnits } from '..';

interface TestNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: TestNode[];
  marks?: Array<{ type: string }>;
}

const text = (value: string, marks?: Array<{ type: string }>): TestNode => ({
  type: 'text',
  text: value,
  ...(marks ? { marks } : {}),
});

const baseBlock = (id: string, content: TestNode[]): TestNode => ({
  type: 'baseBlock',
  attrs: { id, blockType: 'base' },
  content,
});

const root = (id: string, ...content: TestNode[]): TestNode => ({
  type: 'rootBlock',
  attrs: { id },
  content,
});

/** 前端 ProseMirror 节点和后端持久化 JSON 共用同一份样例，两端必须得到同一个数。 */
const sampleDocument = {
  type: 'doc',
  content: [
    root('root-heading',
      {
        type: 'headingBlock',
        attrs: { id: 'heading', blockType: 'heading', level: 1 },
        content: [text('周报'), text('he', [{ type: 'bold' }]), text('llo'), text(' 123')],
      }),
    root('root-body',
      baseBlock('body', [
        text('本周汇报见下方演示稿。'),
        { type: 'documentReference', attrs: { documentId: 'demo-doc', referenceId: 'ref-1' } },
        text('另见'),
        {
          type: 'citationNode',
          attrs: {
            citationId: 'citation-1',
            sourceId: 'source-1',
            sourceType: 'web',
            title: '来源标题不计入',
            snippet: '来源摘要也不计入',
          },
        },
        { type: 'inlineLatex', attrs: { id: 'inline-latex', latexSource: 'x^2+1' } },
        { type: 'columnReference', attrs: { refKey: 'status', label: '状态' } },
        text(' 共 2 项'),
      ])),
    root('root-alpha', baseBlock('alpha', [text('Alpha')])),
    root('root-beta', baseBlock('beta', [text('Beta')])),
    root('root-html',
      { type: 'htmlBlock', attrs: { id: 'html', blockType: 'html', source: '<p>你好 hello</p>' } }),
    root('root-image',
      {
        type: 'imageBlock',
        attrs: {
          id: 'image-1',
          blockType: 'image',
          src: 'https://example.com/should-not-count.png',
          alt: 'alt words ignored',
          title: 'title ignored',
          caption: '图注 caption',
        },
      }),
    root('root-latex',
      { type: 'latexBlock', attrs: { id: 'block-latex', blockType: 'latex', latexSource: '\\frac{a}{b} = c' } }),
    root('root-chart',
      {
        type: 'chartBlock',
        attrs: {
          id: 'chart',
          blockType: 'chart',
          spec: {
            chartType: 'bar',
            title: '营收图',
            categories: ['甲', '乙'],
            series: [{ name: '收入', values: [1, 2] }],
          },
        },
      }),
    root('root-bibliography',
      { type: 'bibliographyBlock', attrs: { id: 'bibliography', blockType: 'bibliography', styleId: 'numeric' } }),
    root('root-table',
      {
        type: 'table',
        attrs: { id: 'table', blockType: 'table' },
        content: [{
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              content: [{
                type: 'tableCellContentBlock',
                attrs: { id: 'cell-header', blockType: 'tableCellContent' },
                content: [
                  text('表头'),
                  { type: 'columnReference', attrs: { refKey: 'status', label: '状态' } },
                ],
              }],
            },
            {
              type: 'tableCell',
              content: [{
                type: 'tableCellContentBlock',
                attrs: { id: 'cell-body', blockType: 'tableCellContent' },
                content: [text('单元格 1')],
              }],
            },
          ],
        }],
      }),
  ],
};

// 周报(2)+hello(1)+123(1)=4；正文 10+2+3=15；Alpha 1；Beta 1；
// HTML 源码 5；图注 3；表格 2+4=6；其余原子节点不计。
const SAMPLE_COUNT = 35;

describe('文档字数统计口径', () => {
  it('普通文字计入；同一段落相邻文字节点先拼接再数，块与块之间断开', () => {
    const document: TestNode = {
      type: 'doc',
      content: [
        root('p', baseBlock('p', [text('he'), text('llo', [{ type: 'bold' }]), text(' world')])),
        root('a', baseBlock('a', [text('Alpha')])),
        root('b', baseBlock('b', [text('Beta')])),
      ],
    };
    // "he"+"llo"+" world" = "hello world" 两个词；Alpha 与 Beta 分块不拼成 "AlphaBeta"。
    expect(countDocumentTextUnits(document)).toBe(4);
  });

  it('文档引用不把内部链接或目标标题算进本文字数', () => {
    const document: TestNode = {
      type: 'doc',
      content: [
        root('p', baseBlock('p', [
          text('本周汇报见下方演示稿。'),
          { type: 'documentReference', attrs: { documentId: 'slides', referenceId: 'ref-demo' } },
        ])),
      ],
    };
    expect(countDocumentTextUnits(document)).toBe(10);
  });

  it('htmlBlock 计源码；图片只计 caption，不计 alt 和地址', () => {
    const document: TestNode = {
      type: 'doc',
      content: [
        root('html', { type: 'htmlBlock', attrs: { source: '<p>你好 hello</p>' } }),
        root('image', {
          type: 'imageBlock',
          attrs: {
            src: 'https://example.com/a.png',
            alt: 'alternative words ignored',
            title: 'title ignored',
            caption: '图注 caption',
          },
        }),
      ],
    };
    expect(countDocumentTextUnits(document)).toBe(8);
  });

  it('文档引用、文献引用、公式、图表、音频和表格列引用等原子节点不计', () => {
    const document: TestNode = {
      type: 'doc',
      content: [
        root('inline', baseBlock('inline', [
          text('计'),
          { type: 'documentReference', attrs: { documentId: 'doc', referenceId: 'ref', label: '引用文字' } },
          { type: 'citationNode', attrs: { title: '来源标题', snippet: '来源摘要' } },
          { type: 'inlineLatex', attrs: { latexSource: 'x^2' } },
          { type: 'inlineMath', attrs: { latex: 'y^2' } },
          { type: 'columnReference', attrs: { label: '状态' } },
        ])),
        root('blocks',
          { type: 'latexBlock', attrs: { latexSource: '\\frac{a}{b}' } },
          { type: 'blockMath', attrs: { latex: '\\sum x' } },
          { type: 'chartBlock', attrs: { spec: { title: '图表标题' } } },
          { type: 'audioBlock', attrs: { title: '音频', caption: '音频说明' } },
          { type: 'bibliographyBlock', attrs: { styleId: 'numeric' } }),
      ],
    };
    expect(countDocumentTextUnits(document)).toBe(1);
  });

  it('同一份样例的 JSON 节点与 ProseMirror 节点得到同一个字数', () => {
    const proseMirrorDocument = workspaceMarkdownSchemaLite.nodeFromJSON(sampleDocument);
    expect(countDocumentTextUnits(sampleDocument)).toBe(SAMPLE_COUNT);
    expect(countDocumentTextUnits(proseMirrorDocument)).toBe(SAMPLE_COUNT);
  });

  it('跨块和表格里的文字按同一规则计入，原子节点保持不计', () => {
    const document: TestNode = {
      type: 'doc',
      content: [
        root('table', {
          type: 'table',
          content: [{
            type: 'tableRow',
            content: [{
              type: 'tableCell',
              content: [{
                type: 'tableCellContentBlock',
                content: [
                  text('格'),
                  { type: 'columnReference', attrs: { label: '列' } },
                  text('2'),
                ],
              }],
            }],
          }],
        }),
      ],
    };
    // “格”1、数字词“2”1，列引用“列”不计。
    expect(countDocumentTextUnits(document)).toBe(2);
  });
});
