import { describe, expect, it } from 'vitest';
import { getMarkdown, parseMarkdownToStructure } from '../src';

describe('mathInline fast path parity', () => {
  it('parses delimiter-free paragraphs with many inline special chars identically and without errors', () => {
    const md = getMarkdown('math-fastpath-plain');
    const paragraph = Array.from(
      { length: 40 },
      (_, idx) => `**bold_${idx}** *italic_${idx}* [link_${idx}](https://example.com/${idx}) \`code_${idx}\``,
    ).join(' — ');
    const nodes = parseMarkdownToStructure(paragraph, md);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.type).toBe('paragraph');
    expect((nodes[0] as { raw?: string }).raw).toBe(paragraph);
  });

  it('continues to parse $...$, \\(...\\), and bold+math inline expressions identically', () => {
    const md = getMarkdown('math-fastpath-formulas');
    const dollarNodes = parseMarkdownToStructure('Energy is $E = mc^2$ and **$a+b$**.', md);
    expect(JSON.stringify(dollarNodes)).toContain('"type":"math_inline"');
    expect(JSON.stringify(dollarNodes)).toContain('E = mc^2');
    expect(JSON.stringify(dollarNodes)).toContain('a+b');

    const parenNodes = parseMarkdownToStructure('Formula \\(x^2 + y^2 = r^2\\) done.', md);
    expect(JSON.stringify(parenNodes)).toContain('"type":"math_inline"');
    expect(JSON.stringify(parenNodes)).toContain('x^2 + y^2 = r^2');
  });
});
