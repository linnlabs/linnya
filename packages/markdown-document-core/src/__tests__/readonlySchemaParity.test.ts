// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { createMarkdownDocumentExtensions } from '../functions/createMarkdownDocumentExtensions';
import {
  createMarkdownDocumentFragment,
  readonlyMarkdownSchema,
} from '../functions/readonlyMarkdownDocument';
import { assertMarkdownDocument } from '../functions/assertMarkdownDocument';
import { renderMarkdownMathematics } from '../functions/renderMarkdownMathematics';
import type { JsonValue } from '@app/schemas';

describe('readonlyMarkdownSchema 与完整 Tiptap 扩展 Schema 严格一致', () => {
  const fullSchema = getSchema(createMarkdownDocumentExtensions());

  it('节点与标记集合、属性键、内容表达式与关键约束完全一致', () => {
    expect(Object.keys(readonlyMarkdownSchema.nodes).sort()).toEqual(
      Object.keys(fullSchema.nodes).sort()
    );
    expect(Object.keys(readonlyMarkdownSchema.marks).sort()).toEqual(
      Object.keys(fullSchema.marks).sort()
    );
    for (const [name, fullType] of Object.entries(fullSchema.nodes)) {
      const roType = readonlyMarkdownSchema.nodes[name];
      expect(roType.spec.content, `node ${name} content`).toBe(fullType.spec.content);
      expect(roType.spec.group, `node ${name} group`).toBe(fullType.spec.group);
      expect(roType.spec.inline, `node ${name} inline`).toBe(fullType.spec.inline);
      expect(roType.spec.atom, `node ${name} atom`).toBe(fullType.spec.atom);
      expect(roType.spec.marks, `node ${name} marks`).toBe(fullType.spec.marks);
      expect(roType.spec.defining, `node ${name} defining`).toBe(fullType.spec.defining);
      expect(roType.spec.isolating, `node ${name} isolating`).toBe(fullType.spec.isolating);
      expect(roType.spec.code, `node ${name} code`).toBe(fullType.spec.code);
      expect(Object.keys(roType.spec.attrs ?? {}).sort(), `node ${name} attrs`).toEqual(
        Object.keys(fullType.spec.attrs ?? {}).sort()
      );
    }
    for (const [name, fullMark] of Object.entries(fullSchema.marks)) {
      const roMark = readonlyMarkdownSchema.marks[name];
      expect(roMark.spec.excludes, `mark ${name} excludes`).toBe(fullMark.spec.excludes);
      expect(roMark.spec.inclusive, `mark ${name} inclusive`).toBe(fullMark.spec.inclusive);
      expect(Object.keys(roMark.spec.attrs ?? {}).sort(), `mark ${name} attrs`).toEqual(
        Object.keys(fullMark.spec.attrs ?? {}).sort()
      );
    }
  });

  it('全节点/全标记文档的序列化 HTML 与公式渲染逐字节一致', () => {
    const sampleDoc: JsonValue = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '标题' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '粗体', marks: [{ type: 'bold' }] },
            { type: 'text', text: '斜体', marks: [{ type: 'italic' }] },
            { type: 'text', text: '删除', marks: [{ type: 'strike' }] },
            { type: 'text', text: '下划', marks: [{ type: 'underline' }] },
            { type: 'text', text: '代码', marks: [{ type: 'code' }] },
            { type: 'text', text: '下标', marks: [{ type: 'subscript' }] },
            { type: 'text', text: '上标', marks: [{ type: 'superscript' }] },
            {
              type: 'text',
              text: '红字',
              marks: [{ type: 'textStyle', attrs: { color: '#c00' } }],
            },
            {
              type: 'text',
              text: '高亮',
              marks: [{ type: 'highlight', attrs: { color: '#ff0' } }],
            },
            {
              type: 'text',
              text: '链接',
              marks: [{ type: 'link', attrs: { href: 'https://example.com', title: '示例' } }],
            },
            {
              type: 'text',
              text: '链接代码',
              marks: [
                { type: 'link', attrs: { href: 'https://example.com', title: null } },
                { type: 'bold' },
                { type: 'italic' },
                { type: 'code' },
              ],
            },
            { type: 'hardBreak' },
            { type: 'inlineMath', attrs: { latex: 'E = mc^2' } },
            {
              type: 'documentReference',
              attrs: { documentId: 'doc-1', referenceId: 'ref-1', blockId: 'blk-1' },
            },
          ],
        },
        { type: 'blockMath', attrs: { latex: '\\frac{a}{b}' } },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '引用' }] }],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'const x = 1;' }],
        },
        { type: 'horizontalRule' },
        {
          type: 'orderedList',
          attrs: { start: 3, type: 'a' },
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '有序' }] }],
            },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '无序' }] }],
            },
          ],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '已完成' }] }],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '待办' }] }],
            },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right' },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: '列1' }] }],
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: '值1' }] }],
                },
              ],
            },
          ],
        },
        {
          type: 'image',
          attrs: {
            src: 'asset:a1',
            alt: '图',
            title: '标题',
            width: 200,
            height: 100,
            assetId: 'a1',
          },
        },
        { type: 'fileHtmlBlock', attrs: { source: '<div>raw</div>' } },
      ],
    };

    const fullRoot = document.createElement('div');
    const fullFrag = document.createDocumentFragment();
    DOMSerializer.fromSchema(fullSchema).serializeFragment(
      assertMarkdownDocument(sampleDoc, fullSchema).content,
      { document },
      fullFrag
    );
    renderMarkdownMathematics(fullFrag);
    fullRoot.append(fullFrag);

    const roRoot = document.createElement('div');
    roRoot.append(createMarkdownDocumentFragment(sampleDoc, document));

    expect(roRoot.innerHTML).toBe(fullRoot.innerHTML);
  });
});
