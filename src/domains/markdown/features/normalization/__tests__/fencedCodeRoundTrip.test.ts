import { describe, expect, it } from 'vitest';
import { workspaceListNumbers } from '@linnya/markdown-document-core/workspace-presentation';
import { importMarkdownToDocJson } from '../importMarkdownToDocJson';
import { serializeRootBlockToMarkdown } from '../markdownJsonSerializer';
import { planMarkdownBlocks } from '../markdownBlockPlanner';
import { parseMarkdownToBlocksInNode } from '../parserAdapterNode';
import { workspaceMarkdownSchemaLite } from '../schemaLite';
import { flattenMarkdownDocumentBlocks, serializeMarkdownBlocks } from '../../../shared/markdownBlockProjection';

const bodies = [
  '',
  ' \t',
  '\n  中文 \t\n\n',
  'json\n  { }  ',
  'BEGIN\n```\n# literal heading\n```\nEND',
  '``````\n~~~\n<!-- literal comment -->\n[@ABC234]',
];

describe('fenced code canonical round-trip through real Node WASM', () => {
  it.each(bodies)('preserves literal payload through serializer and import: %j', async code => {
    const canonical = serializeRootBlockToMarkdown({
      type: 'rootBlock',
      content: [{
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: code ? [{ type: 'text', text: code }] : [],
      }],
    });
    const imported = await importMarkdownToDocJson(canonical);
    expect(imported.blockEvents).toHaveLength(1);
    expect(imported.blockEvents[0]).toMatchObject({
      block_type: 'CodeBlock', language: 'text', raw_content_fallback: code,
    });
    expect(imported.docJson?.content).toHaveLength(1);
    expect(serializeRootBlockToMarkdown(imported.docJson?.content[0])).toBe(canonical);
  });

  it('uses a safe tilde fence when the language contains a backtick', async () => {
    const canonical = serializeRootBlockToMarkdown({
      type: 'rootBlock',
      content: [{
        type: 'codeBlock', attrs: { language: 'lang`name' },
        content: [{ type: 'text', text: '~~~~\n```' }],
      }],
    });
    expect(canonical).toBe('~~~~~lang`name\n~~~~\n```\n~~~~~');
    const events = await parseMarkdownToBlocksInNode(canonical);
    expect(events).toEqual([expect.objectContaining({
      block_type: 'CodeBlock', language: 'lang`name', raw_content_fallback: '~~~~\n```',
    })]);
  });

  it.each(['````', '~~~'])('retains surrounding blocks and ignores syntax inside %s', async fence => {
    const body = 'BEGIN\n```\n# heading\n[@ABC234]\n<!-- note -->\n```\nEND';
    const markdown = `Before\n${fence}text extra-info\n${body}\n${fence}\nAfter`;
    const first = await planMarkdownBlocks(markdown);
    expect(first.blockEvents.map(event => event.block_type)).toEqual(['BaseBlock', 'CodeBlock', 'BaseBlock']);
    expect(first.blockEvents[1]?.raw_content_fallback).toBe(body);
    expect(first.annotationComments).toEqual([]);
    expect(first.blocks).toEqual(['Before', `\`\`\`\`text\n${body}\n\`\`\`\``, 'After']);
    const second = await planMarkdownBlocks(first.blocks.join('\n\n'));
    expect(second.blocks).toEqual(first.blocks);
  });

  it('imports nested list, task list, blockquote, and indented code blocks and stays stable on round-trip', async () => {
    const markdown = [
      '1. 外',
      '   - 内',
      '     - [x] 任务项',
      '       ```ts',
      '       const a = {',
      '         b,',
      '',
      '       };',
      '       ```',
      '     - [ ] 后续任务',
      '   - 内二',
      '2. 外二',
      '',
      '> 引用前文',
      '> ```js',
      '> if (ok) {',
      '>   run();',
      '> }',
      '> ```',
      '',
      '> 1. 引用列表',
      '>    - 子项',
      '>      ~~~py',
      '>      def f():',
      '>          return 1',
      '>      ~~~',
      '',
      '    缩进代码',
      '      第二行',
    ].join('\n');

    const first = await importMarkdownToDocJson(markdown);
    if (!first.docJson) throw new Error('Expected parsed docJson');

    const blockSummaries = first.docJson.content.map(root => {
      const inner = root.content?.[0];
      return {
        type: inner?.type,
        language: inner?.attrs?.language,
        level: inner?.attrs?.level,
        start: inner?.attrs?.start,
        text: (inner?.content ?? []).map(child => child.text ?? '').join(''),
      };
    });

    expect(blockSummaries).toEqual([
      { type: 'listItemBlock', language: undefined, level: 0, start: 1, text: '外' },
      { type: 'listItemBlock', language: undefined, level: 1, start: null, text: '内' },
      { type: 'listItemBlock', language: undefined, level: 2, start: null, text: '[x] 任务项' },
      { type: 'codeBlock', language: 'ts', level: undefined, start: undefined, text: 'const a = {\n  b,\n\n};' },
      { type: 'listItemBlock', language: undefined, level: 2, start: null, text: '[ ] 后续任务' },
      { type: 'listItemBlock', language: undefined, level: 1, start: null, text: '内二' },
      { type: 'listItemBlock', language: undefined, level: 0, start: 2, text: '外二' },
      { type: 'quoteBlock', language: undefined, level: undefined, start: undefined, text: '引用前文' },
      { type: 'codeBlock', language: 'js', level: undefined, start: undefined, text: 'if (ok) {\n  run();\n}' },
      { type: 'quoteBlock', language: undefined, level: undefined, start: undefined, text: '1. 引用列表' },
      { type: 'quoteBlock', language: undefined, level: undefined, start: undefined, text: '- 子项' },
      { type: 'codeBlock', language: 'py', level: undefined, start: undefined, text: 'def f():\n    return 1' },
      { type: 'codeBlock', language: '', level: undefined, start: undefined, text: '缩进代码\n  第二行' },
    ]);

    const pmDoc = workspaceMarkdownSchemaLite.nodeFromJSON(first.docJson);
    expect(workspaceListNumbers(pmDoc).map(entry => ({ level: entry.level, value: entry.value }))).toEqual([
      { level: 0, value: 1 },
      { level: 0, value: 2 },
    ]);

    const serializedOnce = serializeMarkdownBlocks(flattenMarkdownDocumentBlocks(first.docJson));
    const second = await importMarkdownToDocJson(serializedOnce);
    if (!second.docJson) throw new Error('Expected second docJson');
    const serializedTwice = serializeMarkdownBlocks(flattenMarkdownDocumentBlocks(second.docJson));
    expect(serializedTwice).toBe(serializedOnce);
    expect(
      second.docJson.content.map(root => {
        const inner = root.content?.[0];
        return {
          type: inner?.type,
          language: inner?.attrs?.language,
          level: inner?.attrs?.level,
          start: inner?.attrs?.start,
          text: (inner?.content ?? []).map(child => child.text ?? '').join(''),
        };
      }),
    ).toEqual(blockSummaries);
  });
});
