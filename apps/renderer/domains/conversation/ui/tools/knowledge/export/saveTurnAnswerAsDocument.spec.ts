// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationCitation } from '@app/schemas';
import { workspaceMarkdownSchemaLite } from 'src/domains/markdown';
import { createMarkdownSerializer } from '@/shared/utils/markdownSerializer';
import { registerWorkspaceDocumentExportPort } from '@/shared/ports/workspaceDocumentExportPort';
import { exportAnswersAsDocument } from '../clipboard/richClipboardActions';
import { importMarkdownToDocJson } from '@/domains/editor/services/markdownConversion';

vi.mock('@/domains/editor/services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const citationSnapshots: ConversationCitation[] = [
  {
    ref: 'iz8bq6',
    index: 1,
    sourceType: 'web',
    url: 'http://127.0.0.1:1/tides',
    docTitle: '合成海岸年鉴',
    snippet: '取得时的来源原文',
    authors: ['Alice', 'Bob'],
    containerTitle: 'Coast Almanac',
    publishedAt: '2026-01-02',
  },
  {
    ref: 'Def567',
    index: 2,
    sourceType: 'knowledge_base',
    docId: 'document-1',
    kbId: 'knowledge-1',
    blockId: 'block-1',
    docTitle: '知识库原件',
    snippet: '块级原文',
  },
];

describe('回答另存为文档（源 Markdown 生成）', () => {
  it('另存为文档的内容等于回答的 Markdown 源，代码块、公式、表格、链接与引用标记完整保留且无界面残留', async () => {
    const sourceMarkdown = [
      '### 潮位记录',
      '',
      '| 站点 | 水位 |',
      '| --- | --- |',
      '| 北岸 | 3 |',
      '| 南岸 | 5 |',
      '',
      '```js',
      'const levels = [3, 5]',
      '```',
      '',
      '$$',
      '\\frac{3+5}{2} = 4',
      '$$',
      '',
      '行内公式 $E=mc^2$ 与示例 `[@iz8bq6]`。',
      '',
      '[打开手册](workspace:/潮位手册.md)',
      '',
      '读数来源 [@iz8bq6] 与 [@Def567]',
    ].join('\n');

    let serializedMarkdown = '';
    const capturedDocNodes: Array<{ type: string; attrs: Record<string, unknown> }> = [];
    const capturedCodeMarkedTexts: string[] = [];
    const capturedLinks: Array<{ text: string; href: unknown }> = [];

    registerWorkspaceDocumentExportPort({
      async saveMarkdownAsDocument(params) {
        const imported = await importMarkdownToDocJson({
          markdown: params.markdown,
          schema: workspaceMarkdownSchemaLite,
          citationHydration: params.citationHydration,
          generateCitationId: params.generateCitationId,
        });
        expect(imported.docJson).not.toBeNull();
        const pmDoc = workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson);
        pmDoc.check();
        pmDoc.descendants(node => {
          if (
            node.type.name === 'codeBlock' ||
            node.type.name === 'latexBlock' ||
            node.type.name === 'inlineLatex' ||
            node.type.name === 'citationNode'
          ) {
            capturedDocNodes.push({ type: node.type.name, attrs: { ...node.attrs } });
          }
          if (node.isText && node.text) {
            if (node.marks.some(mark => mark.type.name === 'code')) {
              capturedCodeMarkedTexts.push(node.text);
            }
            const linkMark = node.marks.find(mark => mark.type.name === 'link');
            if (linkMark) {
              capturedLinks.push({ text: node.text, href: linkMark.attrs.href });
            }
          }
        });
        serializedMarkdown = createMarkdownSerializer({ escapeSpecialChars: false }).serialize(pmDoc);
        return { success: true, documentId: 'saved-doc' };
      },
    });

    const result = await exportAnswersAsDocument({
      sources: [{ content: sourceMarkdown, turnId: 'turn-1' }],
      findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
      generateCitationId: () => crypto.randomUUID(),
      conversationMessage: key => key,
    });

    expect(result).toMatchObject({
      success: true,
      documentId: 'saved-doc',
      hydrationStats: { total: 2, hydrated: 2, missing: [] },
    });

    // 验证结构化块节点真实落地（而非 DOM 文本拼接）。
    expect(capturedDocNodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'codeBlock', attrs: expect.objectContaining({ language: 'js' }) }),
        expect.objectContaining({
          type: 'latexBlock',
          attrs: expect.objectContaining({ latexSource: '\\frac{3+5}{2} = 4' }),
        }),
        expect.objectContaining({
          type: 'inlineLatex',
          attrs: expect.objectContaining({ latexSource: 'E=mc^2' }),
        }),
        expect.objectContaining({
          type: 'citationNode',
          attrs: expect.objectContaining({
            ref: 'iz8bq6',
            sourceType: 'web',
            url: 'http://127.0.0.1:1/tides',
            title: '合成海岸年鉴',
            authors: ['Alice', 'Bob'],
            containerTitle: 'Coast Almanac',
            date: '2026-01-02',
          }),
        }),
        expect.objectContaining({
          type: 'citationNode',
          attrs: expect.objectContaining({
            ref: 'Def567',
            sourceType: 'knowledge_base',
            sourceId: 'document-1',
            kbId: 'knowledge-1',
            blockId: 'block-1',
            title: '知识库原件',
          }),
        }),
      ])
    );

    // 验证行内代码中的 `[@iz8bq6]` 与链接原文字都原样保留，未被误水合或替换。
    expect(capturedDocNodes.filter(node => node.type === 'citationNode')).toHaveLength(2);
    expect(capturedCodeMarkedTexts).toEqual(['[@iz8bq6]']);
    expect(capturedLinks).toEqual([{ text: '打开手册', href: 'workspace:/潮位手册.md' }]);

    // 验证序列化回 Markdown 后与源内容一致，无界面角标/隐藏提示/公式拼接/改写链接文字。
    expect(serializedMarkdown).toContain('### 潮位记录');
    expect(serializedMarkdown).toContain('```js\nconst levels = [3, 5]\n```');
    expect(serializedMarkdown).toContain('$$\n\\frac{3+5}{2} = 4\n$$');
    expect(serializedMarkdown).toContain('$E=mc^2$');
    expect(serializedMarkdown).toContain('[打开手册](workspace:/潮位手册.md)');
    expect(serializedMarkdown).toContain('读数来源 [@iz8bq6] 与 [@Def567]');
    expect(serializedMarkdown).not.toContain('已复制');
    expect(serializedMarkdown).not.toContain('[潮位手册.md](workspace:/潮位手册.md)');
    expect(serializedMarkdown).not.toMatch(/^\s*JS\s*$/m);
  });

  it('缺少快照的引用标记保持原样文本并计入 missing 统计，不阻塞文档保存', async () => {
    let savedPlainText = '';
    const citationRefs: string[] = [];
    registerWorkspaceDocumentExportPort({
      async saveMarkdownAsDocument(params) {
        const imported = await importMarkdownToDocJson({
          markdown: params.markdown,
          schema: workspaceMarkdownSchemaLite,
          citationHydration: params.citationHydration,
          generateCitationId: params.generateCitationId,
        });
        const pmDoc = workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson);
        pmDoc.check();
        savedPlainText = pmDoc.textContent;
        pmDoc.descendants(node => {
          if (node.type.name === 'citationNode' && typeof node.attrs.ref === 'string') {
            citationRefs.push(node.attrs.ref);
          }
        });
        return { success: true, documentId: 'saved-partial' };
      },
    });

    const result = await exportAnswersAsDocument({
      sources: [{ content: '# 汇总\n\n已知 [@iz8bq6] 与未知 [@Zz9999]', turnId: 'turn-1' }],
      findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
      generateCitationId: () => crypto.randomUUID(),
      conversationMessage: key => key,
    });

    expect(result).toMatchObject({
      success: true,
      documentId: 'saved-partial',
      hydrationStats: {
        total: 2,
        hydrated: 1,
        missing: [{ turnId: 'turn-1', ref: 'Zz9999' }],
      },
    });
    expect(citationRefs).toEqual(['iz8bq6']);
    expect(savedPlainText).toContain('与未知 [@Zz9999]');
  });

  it('用回答里的第一个标题命名文档，任意级别都算；代码块注释和引用标记不进文件名', async () => {
    const names: string[] = [];
    registerWorkspaceDocumentExportPort({
      async saveMarkdownAsDocument(params) {
        names.push(params.name);
        return { success: true, documentId: 'saved' };
      },
    });
    const save = (content: string) => exportAnswersAsDocument({
      sources: [{ content, turnId: 'turn-1' }],
      findCitationByRef: () => null,
      generateCitationId: () => crypto.randomUUID(),
      conversationMessage: (key, params) => `${key}|${params?.date}|${params?.time}`,
    });

    await save('```sh\n# 安装依赖\n```\n\n### **潮位** 记录 [@iz8bq6]\n\n正文');
    await save('只有正文，没有标题。');
    await save('## 1/2 季度：A\\B 对比');

    expect(names[0]).toBe('潮位 记录');
    expect(names[1]).toMatch(/^conversation\.turn\.saveAsDocument\.defaultTitle \d{4}-\d{2}-\d{2} \d{4}$/);
    // 分隔符按所有节点名共用的规则换成“-”，删掉会把“1/2 季度”变成别的意思。
    expect(names[2]).toBe('1-2 季度：A-B 对比');
  });
});
