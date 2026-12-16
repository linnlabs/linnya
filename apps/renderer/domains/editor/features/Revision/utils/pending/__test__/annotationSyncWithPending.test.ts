// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarkdownAnnotation, MarkdownRevisionCommitSchema, type MarkdownAnnotation, type MarkdownRevisionSnapshot } from '@app/schemas';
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
import { readAnnotationsFromDocument } from '../../../../Annotation/functions/annotationDocumentState';
import {
  beginMarkdownDocumentSession, loadMarkdownDocumentSession, saveMarkdownDocumentSession, syncMarkdownDocumentSession,
} from '../../../../document-session';
import { useRevisionStore } from '../../../useRevisionStore';

const TABLE = '| 模块 | 现状 |\n| --- | --- |\n| 审阅 | 待定 |';
const review = createMarkdownAnnotation({ id: 'review', content: '审阅建议', author: '审阅者',
  timestamp: '2026-12-01T00:00:00Z', meta: { source: 'review' } });
const editors: Editor[] = [];
beforeEach(() => { vi.clearAllMocks(); setActivePinia(createPinia()); });
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); });

/** 第一段带待处理修订，第二段是普通正文；数据库随后给第一段写入审阅批注。 */
async function setup(original: string, proposal: string) {
  const imported = (await importMarkdownToDocJson(`${original}\n\n后文`)).docJson;
  const [first, ...rest] = imported?.content ?? [];
  const blockId: unknown = first?.attrs?.id;
  if (!imported || !first || typeof blockId !== 'string') throw new Error('测试正文导入失败');
  const content = (annotations: MarkdownAnnotation[]) => ({ ...imported, content: [{ ...first, attrs: { ...first.attrs, annotations } }, ...rest] });
  let saved: MarkdownRevisionSnapshot = { content: content([]), versionNumber: 1, pendingRevisions: [{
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
    editor, store, blockId, setDirty,
    async syncReview() {
      saved = { ...saved, content: content([review]), versionNumber: 2 };
      expect(await syncMarkdownDocumentSession(editor, 'doc')).toBe(2);
    },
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

describe('待处理修订期间收到审阅批注', () => {
  it('用户在修订段里打的字不丢：保存写入原文，接受时与提议合并，并且仍可撤销', async () => {
    const { editor, store, blockId, syncReview, typeAfter, save, lastCommit } = await setup('原文结尾', '改写结尾');
    typeAfter('结尾', '手写');
    await syncReview();
    expect(editor.can().undo()).toBe(true);
    expect((await save()).child(0).textContent).toBe('原文结尾手写');
    await store.acceptAllRevisions(blockId);
    expect(lastCommit().decision).toEqual({ mode: 'accept', blockId, mergedBlockIds: [blockId] });
    const accepted = editor.schema.nodeFromJSON(lastCommit().baseline).child(0);
    expect(accepted.textContent).toBe('改写结尾手写');
    expect(accepted.attrs.annotations).toEqual([review]);
  });

  it('只多了批注不算改过正文，接受时仍由后端按原始提议替换，链接等格式不丢', async () => {
    const { store, blockId, syncReview, lastCommit } = await setup('原文', '[链接](https://example.com)');
    await syncReview();
    await store.acceptAllRevisions(blockId);
    expect(lastCommit().decision).toEqual({ mode: 'accept', blockId });
  });

  it('待处理的新增行仍不能打字，已有单元格照常编辑', async () => {
    const { editor, syncReview, typeAfter, save } = await setup(TABLE, `${TABLE}\n| 新增行 | 提议 |`);
    await syncReview();
    const before = editor.state.doc;
    typeAfter('新增行', '丢失的字');
    expect(editor.state.doc).toBe(before);
    typeAfter('待定', '（本地）');
    expect((await save()).child(0).textContent).toContain('待定（本地）');
  });

  it('改过表格所在段的属性后，待处理的新增行仍不能打字', async () => {
    const { editor, typeAfter } = await setup(TABLE, `${TABLE}\n| 新增行 | 提议 |`);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, { ...editor.state.doc.child(0).attrs, backgroundColor: 'red_bg' }));
    const before = editor.state.doc;
    typeAfter('新增行', '丢失的字');
    expect(editor.state.doc).toBe(before);
  });

  it('段落改成表格时批注只显示一份，删除批注后仍能保存', async () => {
    const { editor, syncReview, typeAfter, save } = await setup('原文', TABLE);
    await syncReview();
    expect(readAnnotationsFromDocument(editor.state.doc).map(annotation => annotation.id)).toEqual(['review']);
    typeAfter('后文', '继续写');
    let position = -1;
    editor.state.doc.forEach((node, pos) => { if (node.attrs.annotations.length) position = pos; });
    editor.view.dispatch(editor.state.tr.setNodeAttribute(position, 'annotations', []));
    const document = await save();
    expect(document.child(0).textContent).toBe('原文');
    expect(document.child(0).attrs.annotations).toEqual([]);
    expect(document.child(1).textContent).toBe('后文继续写');
  });
});

describe('各类整块提议显示后，用户在别处打字仍能保存', () => {
  it.each([
    ['表格', TABLE], ['标题', '## 标题'], ['列表项', '- 列表项'], ['代码', '```ts\nconst a = 1\n```'],
    ['公式', '$$\nx^2\n$$'], ['行内公式', '含 $x$ 的正文'], ['分割线', '---'], ['引用块', '> 引用'],
  ])('段落改成%s', async (_name, proposal) => {
    const { typeAfter, save } = await setup('原文', proposal);
    typeAfter('后文', '继续写');
    const document = await save();
    expect(document.child(0).textContent).toBe('原文');
    expect(document.child(1).textContent).toBe('后文继续写');
  });
});
