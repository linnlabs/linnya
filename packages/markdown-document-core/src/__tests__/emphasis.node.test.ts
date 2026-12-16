import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import emphasisCases from '../../../parser-wasm/fixtures/cjk-emphasis.json';
import { assertMarkdownDocument, createMarkdownDocumentExtensions, parseMarkdownDocument, serializeMarkdownDocument } from '../index';

const schema = getSchema(createMarkdownDocumentExtensions());

describe('便携正文的中日韩强调范围', () => {
  it.each(emphasisCases)('$markdown', ({ markdown, text, ranges }) => {
    const parsed = parseMarkdownDocument(markdown);
    const doc = assertMarkdownDocument(parsed, schema);
    expect(doc.textContent).toBe(text);
    // 列表、链接和代码会改变节点位置，按文字的 UTF-16 偏移逐段核对。
    let offset = 0;
    doc.descendants(node => {
      if (!node.isText) return;
      for (let index = 0; index < node.nodeSize; index++, offset++) {
        const actual = node.marks.map(mark => mark.type.name).filter(name => ['bold', 'italic', 'strike'].includes(name));
        const expected = ranges.filter(range => range.start <= offset && offset < range.end).map(range => range.mark);
        expect(actual.sort(), `offset ${offset}`).toEqual(expected.sort());
      }
    });
    const written = serializeMarkdownDocument(parsed);
    expect(parseMarkdownDocument(written)).toEqual(parsed);
  });

  it('交叉强调延伸到链接之后，重叠部分和后文均保留各自的样式', () => {
    const source = '*甲**乙[丙](url)***<strong>丁</strong>';
    const parsed = parseMarkdownDocument(source);
    const written = serializeMarkdownDocument(parsed);
    expect(parseMarkdownDocument(written)).toEqual(parsed);
    expect(written).toBe(source);
  });

  it('单波浪保持下标，双波浪只划去选中的旧值', () => {
    const source = 'H~2~O、~单波浪：~后文、~~旧价：~~新价';
    const doc = assertMarkdownDocument(parseMarkdownDocument(source), schema);
    const marked: string[] = [];
    doc.descendants(node => {
      for (const mark of node.marks) marked.push(`${mark.type.name} ${node.text}`);
    });
    expect(marked).toEqual(['subscript 2', 'subscript 单波浪：', 'strike 旧价：']);
    expect(serializeMarkdownDocument(doc.toJSON())).toBe(source);
  });
});
