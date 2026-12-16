import { expect, it } from 'vitest';
import { planMarkdownBlocks, projectOutsideMarkdownHtml, validateMarkdownDocJson } from '..';
import { projectMarkdownCitationTokens } from '../../../../citation';

it('只改写块外的引用，正确区分代码中相同的 HTML 与真实块，保留批注边界', async () => {
  const html = '> <div>\n> [@Abc234]\n> </div>  ';
  const prefix = `😀 [@Abc234]\n\n\`\`\`\n${html}\n\`\`\`\n\n`;
  const markdown = `${prefix}${html}\n\n<!-- 备注 -->`;
  const plan = await planMarkdownBlocks(markdown);
  expect(plan.annotationComments).toHaveLength(1);
  expect(plan.bodyBlocks[plan.bodyBlocks.length - 1]).toBe(html);
  expect(plan.text).toContain(`${html}\n\n<!--`);
  expect((await planMarkdownBlocks(plan.text)).text).toBe(plan.text);
  expect(projectOutsideMarkdownHtml(markdown, body => projectMarkdownCitationTokens({
    markdown: body, resolveRef: () => '[@Def567]',
  }))).toBe(markdown.replace('Abc234', 'Def567'));
});

it('源码必填，既有文字段落仍按普通段落读取', () => {
  const root = { type: 'rootBlock', attrs: { id: 'root' } };
  expect(() => validateMarkdownDocJson({ type: 'doc', content: [{ ...root, content: [{ type: 'htmlBlock' }] }] })).toThrow();
  const text = { type: 'text', text: '<div>示例</div>' };
  expect(validateMarkdownDocJson({ type: 'doc', content: [{ ...root, content: [{ type: 'baseBlock', content: [text] }] }] })
    .content[0]?.content?.[0]).toMatchObject({ type: 'baseBlock', content: [text] });
});
