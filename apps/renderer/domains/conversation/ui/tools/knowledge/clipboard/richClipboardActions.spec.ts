// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import StarterKit from '@tiptap/starter-kit';
import type { ConversationCitation } from '@app/schemas';
import { CitationNode } from '../../../../../editor/features/citation/nodes/CitationNode';
import { registerWorkspaceDocumentExportPort } from '../../../../../../shared/ports/workspaceDocumentExportPort';
import { registerMarkdownClipboardHtmlPort } from '../../../../../../shared/ports/markdownClipboardHtmlPort';
import { createMarkdownClipboardHtml } from '../../../../../../app/layout/orchestration/markdownClipboardHtml';
import {
  copyAnswersToClipboard,
  exportAnswersAsDocument,
} from './richClipboardActions';
import { workspaceMarkdownSchemaLite } from 'src/domains/markdown';
import { importMarkdownToDocJson } from '@/domains/editor/services/markdownConversion';

// 复制走真实的无文档编辑器 schema；扩展注册表会连带加载 IPC 网关，这里给一个桌面接口替身。
vi.hoisted(() => {
  Object.assign(window, { electronAPI: {} });
});

vi.mock('@/domains/editor/services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

// 导出 schema 第一次用到时才加载整个编辑器扩展注册表，慢机器上要好几秒。加载不是这里要验证的行为，
// 放在用例外先完成，不占用例自己的时限。
beforeAll(async () => {
  await import('@/domains/editor/core/extensionRegistry');
}, 60_000);

const editors: Editor[] = [];

afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  vi.unstubAllGlobals();
});

const citationSnapshots: ConversationCitation[] = [
  {
    ref: 'Abc234', index: 1, sourceType: 'web',
    url: 'https://example.com/article', docTitle: '文章标题', snippet: '取得时的来源原文',
    authors: ['Alice', 'Bob', 'Carol'], containerTitle: 'Journal of Examples',
    publishedAt: '2026-01-02',
  },
  {
    ref: 'Def567', index: 2, sourceType: 'knowledge_base',
    docId: 'document-1', kbId: 'knowledge-1', blockId: 'block-1',
    docTitle: '知识库原件', snippet: '块级原文',
  },
];

function createEditor(): Editor {
  const editor = new Editor({ extensions: [StarterKit, CitationNode] });
  editors.push(editor);
  return editor;
}

function assertPreservedSnapshots(editor: Editor): void {
  const snapshots: Record<string, unknown>[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name === 'citationNode') snapshots.push(node.attrs);
  });
  expect(snapshots).toHaveLength(2);
  expect(snapshots[0]).toMatchObject({
    ref: 'Abc234', sourceType: 'web', sourceId: 'https://example.com/article',
    url: 'https://example.com/article', title: '文章标题', snippet: '取得时的来源原文',
    authors: ['Alice', 'Bob', 'Carol'], containerTitle: 'Journal of Examples', date: '2026-01-02',
  });
  expect(snapshots[1]).toMatchObject({
    ref: 'Def567', sourceType: 'knowledge_base', sourceId: 'document-1',
    kbId: 'knowledge-1', blockId: 'block-1', title: '知识库原件', snippet: '块级原文',
  });
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('clipboard blob did not contain text'));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function copyToStubClipboard(content: string): Promise<{ plain: string; html: string; missing: number }> {
  const written: Array<Record<string, Blob>> = [];
  class ClipboardItemStub {
    constructor(readonly items: Record<string, Blob>) {}
  }
  vi.stubGlobal('ClipboardItem', ClipboardItemStub);
  vi.stubGlobal('ClipboardEvent', Event);
  vi.stubGlobal('navigator', {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    clipboard: {
      write: async (items: ClipboardItemStub[]) => {
        written.push(...items.map(item => item.items));
      },
    },
  });
  setActivePinia(createPinia());
  registerMarkdownClipboardHtmlPort(createMarkdownClipboardHtml());
  const result = await copyAnswersToClipboard({
    sources: [{ content, turnId: 'turn-1' }],
    copyScope: 'turn-answer',
    findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
    generateCitationId: () => crypto.randomUUID(),
    conversationMessage: key => key,
  });
  expect(result).toMatchObject({ success: true, wroteHtml: true });
  expect(written).toHaveLength(1);
  return {
    plain: await readBlobText(written[0]['text/plain']),
    html: await readBlobText(written[0]['text/html']),
    missing: result.hydrationStats?.missing.length ?? 0,
  };
}

describe('Conversation rich copy and save-as citation metadata', () => {
  const findCitationByRef = (_turnId: string, ref: string) => (
    citationSnapshots.find(citation => citation.ref === ref) ?? null
  );

  it('富复制由回答源 Markdown 生成：代码、公式、表格和文件链接保持原样，不带任何界面文字', async () => {
    const source = [
      '### 潮位记录',
      '',
      '| 站点 | 水位 |',
      '| --- | --- |',
      '| 北岸 | 3 |',
      '',
      '```js',
      'const levels = [3, 5]',
      '```',
      '',
      '$$',
      '\\frac{a_1}{b_2} \\{x\\}',
      '$$',
      '',
      '行内公式 $E_{k}=mc^2$ 与示例 `[@Abc234]`。',
      '',
      '[打开手册](workspace:/潮位手册.md)',
    ].join('\n');

    const { plain, html } = await copyToStubClipboard(source);

    expect(plain).toBe(source);
    const copied = new DOMParser().parseFromString(html, 'text/html');
    expect(copied.querySelector('[data-linnya-copy-scope="turn-answer"] table td')?.textContent).toBe('北岸');
    expect(copied.querySelector('pre > code.language-js')?.textContent).toBe('const levels = [3, 5]\n');
    expect(copied.querySelector('div[data-type="latexBlock"] pre > code')?.textContent).toBe('\\frac{a_1}{b_2} \\{x\\}');
    expect(copied.querySelector('span[data-type="inlineLatex"]')?.textContent).toBe('$E_{k}=mc^2$');
    const link = copied.querySelector('a');
    expect([link?.textContent, decodeURI(link?.getAttribute('href') ?? '')]).toEqual(['打开手册', 'workspace:/潮位手册.md']);
    // 行内代码里的引用写法是示例文字，不能变成引用节点。
    expect(copied.querySelector('[data-type="citation"]')).toBeNull();
  });

  it('富复制的实际 HTML 粘贴后保留全部作者、刊名和知识库 ID，Editor JSON 重载后仍完整', async () => {
    const { html, missing } = await copyToStubClipboard('正文 [@Abc234] [@Def567]');
    expect(missing).toBe(0);
    const target = createEditor();
    expect(target.view.pasteHTML(html)).toBe(true);
    assertPreservedSnapshots(target);
    const reloaded = createEditor();
    reloaded.commands.setContent(structuredClone(target.getJSON()));
    assertPreservedSnapshots(reloaded);
  });

  it('回答里转义过的字面符号复制到外部后仍是文字，不变成标题、列表或强调', async () => {
    const { html } = await copyToStubClipboard([
      '\\# 不是标题',
      '',
      '2026\\. 年度计划',
      '',
      '文件名 \\*\\*a\\*\\* 与 \\<div> 标签',
    ].join('\n'));
    const copied = new DOMParser().parseFromString(html, 'text/html');
    expect(copied.querySelector('h1, ol, strong')).toBeNull();
    expect([...copied.querySelectorAll('p')].map(p => p.textContent)).toEqual([
      '# 不是标题',
      '2026. 年度计划',
      '文件名 **a** 与 <div> 标签',
    ]);
  });

  it('缺少来源快照的引用按原文复制，不伪造引用节点', async () => {
    const { html, missing } = await copyToStubClipboard('已知 [@Abc234] 与未知 [@Zz9999]');
    expect(missing).toBe(1);
    const copied = new DOMParser().parseFromString(html, 'text/html');
    expect(copied.querySelectorAll('[data-type="citation"]')).toHaveLength(1);
    expect(copied.body.textContent).toContain('与未知 [@Zz9999]');
  });

  it('另存操作把源 Markdown 与完整引用快照交给 Workspace port，按真实导入链解析后不丢元数据', async () => {
    const names: string[] = [];
    const snapshots: Record<string, unknown>[] = [];
    registerWorkspaceDocumentExportPort({
      async saveMarkdownAsDocument(params) {
        names.push(params.name);
        // app-level 导出用例使用同一个 importMarkdownToDocJson 入口；此处隔离存储与导航副作用。
        const imported = await importMarkdownToDocJson({
          markdown: params.markdown,
          schema: workspaceMarkdownSchemaLite,
          citationHydration: params.citationHydration,
          generateCitationId: params.generateCitationId,
        });
        expect(imported.docJson).not.toBeNull();
        const doc = workspaceMarkdownSchemaLite.nodeFromJSON(imported.docJson);
        doc.check();
        doc.descendants(node => {
          if (node.type.name === 'citationNode') snapshots.push(node.attrs);
        });
        return { success: true, documentId: 'saved-document' };
      },
    });
    const result = await exportAnswersAsDocument({
      sources: [{ content: '# 独立文档\n\n正文 [@Abc234] [@Def567]', turnId: 'turn-1' }],
      findCitationByRef,
      generateCitationId: () => crypto.randomUUID(),
      conversationMessage: key => key,
    });
    expect(result).toMatchObject({
      success: true, documentId: 'saved-document',
      hydrationStats: { total: 2, hydrated: 2, missing: [] },
    });
    expect(names).toEqual(['独立文档']);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toMatchObject({
      ref: 'Abc234', sourceType: 'web', sourceId: 'https://example.com/article',
      url: 'https://example.com/article', title: '文章标题', snippet: '取得时的来源原文',
      authors: ['Alice', 'Bob', 'Carol'], containerTitle: 'Journal of Examples', date: '2026-01-02',
    });
    expect(snapshots[1]).toMatchObject({
      ref: 'Def567', sourceType: 'knowledge_base', sourceId: 'document-1',
      kbId: 'knowledge-1', blockId: 'block-1', title: '知识库原件', snippet: '块级原文',
    });
  });
});
