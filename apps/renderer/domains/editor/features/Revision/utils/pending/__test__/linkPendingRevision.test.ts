// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownRevisionCommitSchema, type MarkdownRevisionSnapshot } from '@app/schemas';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { importMarkdownToDocJson } from 'src/domains/markdown';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit } }));
vi.mock('../../../../../../../shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('../../../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../../../../../core/extensionRegistry';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession, saveMarkdownDocumentSession } from '../../../../document-session';
import { useRevisionStore } from '../../../useRevisionStore';

const editors: Editor[] = [];
beforeEach(() => { vi.clearAllMocks(); setActivePinia(createPinia()); });
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); });

async function setup(original: string, proposal: string) {
  const imported = (await importMarkdownToDocJson(`${original}\n\n后文`)).docJson;
  const [first] = imported?.content ?? [];
  const blockId: unknown = first?.attrs?.id;
  if (!imported || !first || typeof blockId !== 'string') throw new Error('测试正文导入失败');
  let saved: MarkdownRevisionSnapshot = { content: imported, versionNumber: 1, pendingRevisions: [{
    id: 'pending', revision: 1, blockId, newMarkdown: proposal, source: 'ai', operation: 'update',
    metaJson: JSON.stringify({ operation: 'update' }), createdAt: 1, updatedAt: 1 }] };
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }) });
  editors.push(editor);
  mocks.read.mockImplementation(async () => ({ success: true, data: saved }));
  mocks.commit.mockImplementation(async (input: unknown) => {
    saved = { ...saved, content: MarkdownRevisionCommitSchema.parse(input).baseline, versionNumber: saved.versionNumber + 1 };
    return { success: true, data: saved };
  });
  const setDirty = vi.fn();
  await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, 'doc', { setDirty, reportError: vi.fn() }));
  const store = useRevisionStore(editor);
  expect(store.getCanonicalSession(blockId)?.projection).toBe('ready');
  return {
    editor, store, blockId,
    typeAfter(text: string, typed: string) {
      let position = -1;
      editor.state.doc.descendants((node, pos) => { if (node.isText && node.text?.includes(text)) position = pos + node.text.indexOf(text) + text.length; });
      if (position < 0) throw new Error(`文档里没有“${text}”`);
      editor.view.dispatch(editor.state.tr.insertText(typed, position));
    },
    async save() {
      await saveMarkdownDocumentSession(editor, 'doc');
      expect(setDirty).toHaveBeenLastCalledWith(false);
      return editor.schema.nodeFromJSON(saved.content);
    },
    lastCommit: () => MarkdownRevisionCommitSchema.parse(mocks.commit.mock.lastCall?.[0]),
  };
}

interface ObservedLink {
  text: string;
  href: string | null;
  title: string | null;
  bold: boolean;
  changeType: string | null;
  markNames: string[];
}

function readLinks(root: ProseMirrorNode): ObservedLink[] {
  const links: ObservedLink[] = [];
  root.descendants(node => {
    if (!node.isText) return;
    const link = node.marks.find(mark => mark.type.name === 'link');
    if (!link) return;
    const revision = node.marks.find(mark => mark.type.name === 'revisionMark');
    links.push({
      text: node.text ?? '',
      href: typeof link.attrs.href === 'string' ? link.attrs.href : null,
      title: typeof link.attrs.title === 'string' ? link.attrs.title : null,
      bold: node.marks.some(mark => mark.type.name === 'bold'),
      changeType: typeof revision?.attrs.changeType === 'string' ? revision.attrs.changeType : null,
      markNames: node.marks.map(mark => mark.type.name),
    });
  });
  return links;
}

function acceptedRoot(editor: Editor, baseline: unknown) {
  return editor.schema.nodeFromJSON(baseline).child(0);
}

describe('待处理修订中的链接', () => {
  it('提议含链接时打字后接受，提交正文仍保留链接 href', async () => {
    const { editor, store, blockId, typeAfter, lastCommit } = await setup('原文', '[链接](https://example.com)末尾');
    expect(readLinks(editor.state.doc)).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://example.com', changeType: 'insert' }),
    ]);

    typeAfter('末尾', '手写');
    await store.acceptAllRevisions(blockId);

    expect(lastCommit().decision).toEqual({ mode: 'accept', blockId, mergedBlockIds: [blockId] });
    const accepted = acceptedRoot(editor, lastCommit().baseline);
    expect(accepted.textContent).toBe('链接末尾手写');
    expect(readLinks(accepted)).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://example.com', changeType: null }),
    ]);
  });

  it('原文已有链接，提议只改链接后面的字时链接那段不出现修订标记', async () => {
    const { editor } = await setup('[链接](https://example.com)旧', '[链接](https://example.com)新');
    expect(readLinks(editor.state.doc)).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://example.com', changeType: null }),
    ]);
  });

  it('只改网址文字不变时预览显示删旧加新，未接受保存还原旧网址，接受后是新网址', async () => {
    const { editor, store, blockId, typeAfter, save, lastCommit } = await setup(
      '[链接](https://old.example)末尾',
      '[链接](https://new.example)末尾',
    );
    expect(readLinks(editor.state.doc)).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://old.example', changeType: 'delete' }),
      expect.objectContaining({ text: '链接', href: 'https://new.example', changeType: 'insert' }),
    ]);

    const saved = await save();
    expect(readLinks(saved.child(0))).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://old.example', changeType: null }),
    ]);

    typeAfter('末尾', '手写');
    await store.acceptAllRevisions(blockId);
    expect(lastCommit().decision).toEqual({ mode: 'accept', blockId, mergedBlockIds: [blockId] });
    expect(readLinks(acceptedRoot(editor, lastCommit().baseline))).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://new.example', changeType: null }),
    ]);
  });

  it('表格单元格里的链接同样保留并在网址变化时显示修订', async () => {
    const original = '| 模块 | 链接 |\n| --- | --- |\n| 审阅 | [链接](https://old.example)末尾 |';
    const proposal = '| 模块 | 链接 |\n| --- | --- |\n| 审阅 | [链接](https://new.example)末尾 |';
    const { editor, store, blockId, typeAfter, save, lastCommit } = await setup(original, proposal);
    expect(readLinks(editor.state.doc)).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://old.example', changeType: 'delete' }),
      expect.objectContaining({ text: '链接', href: 'https://new.example', changeType: 'insert' }),
    ]);

    const saved = await save();
    expect(readLinks(saved.child(0))).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://old.example', changeType: null }),
    ]);

    typeAfter('末尾', '手写');
    await store.acceptAllRevisions(blockId);
    expect(lastCommit().decision).toEqual({ mode: 'accept', blockId, mergedBlockIds: [blockId] });
    expect(readLinks(acceptedRoot(editor, lastCommit().baseline))).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://new.example', changeType: null }),
    ]);
  });

  it('粗体与链接叠加时两种标记都保留', async () => {
    const { editor, store, blockId, typeAfter, lastCommit } = await setup('原文', '[**链接**](https://example.com)末尾');
    const projected = readLinks(editor.state.doc);
    expect(projected).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://example.com', bold: true, changeType: 'insert' }),
    ]);
    expect(projected[0]?.markNames.indexOf('revisionMark')).toBeGreaterThan(projected[0]?.markNames.indexOf('link') ?? -1);

    typeAfter('末尾', '手写');
    await store.acceptAllRevisions(blockId);
    const accepted = readLinks(acceptedRoot(editor, lastCommit().baseline));
    expect(accepted).toEqual([
      expect.objectContaining({ text: '链接', href: 'https://example.com', bold: true, changeType: null }),
    ]);
  });
});
