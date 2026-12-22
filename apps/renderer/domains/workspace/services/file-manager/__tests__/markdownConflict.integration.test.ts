// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Node, type JSONContent } from '@tiptap/core';
import { Editor } from '@tiptap/vue-3';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { useFileStore } from '@/app/active-document';
import { useNotificationStore } from '@/app/notification';
import { registerMarkdownDocumentEditorRuntimePort } from '@/shared/ports/markdownDocumentEditorRuntimePort';
import { RevisionMark } from '@/domains/editor/extensions/revision/RevisionMark';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession } from '@/domains/editor/features/document-session';
import { markdownHandler } from '../handlers/markdown';

const gateway = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn(), edit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {
  'read-document': gateway.read,
  'commit-markdown-revision': gateway.commit,
  commitMarkdownRootEdit: gateway.edit,
} }));

const Root = Node.create({
  name: 'rootBlock',
  group: 'block',
  content: 'baseBlock+',
  addAttributes: () => ({ id: { default: null }, annotations: { default: [] } }),
  parseHTML: () => [{ tag: 'section' }],
  renderHTML: ({ HTMLAttributes }) => ['section', HTMLAttributes, 0],
});
const Base = Paragraph.extend({ name: 'baseBlock', addAttributes: () => ({ id: { default: null } }) });

interface TestBlock {
  readonly id: string;
  readonly text: string;
}

function documentJson(blocks: readonly TestBlock[]): JSONContent {
  return {
    type: 'doc',
    content: blocks.map(block => ({
      type: 'rootBlock',
      attrs: { id: block.id },
      content: [{
        type: 'baseBlock',
        attrs: { id: `content-${block.id}` },
        content: [{ type: 'text', text: block.text }],
      }],
    })),
  };
}

function snapshotOf(blocks: readonly TestBlock[], versionNumber = 1) {
  return { content: documentJson(blocks), pendingRevisions: [], versionNumber };
}

const editors: Editor[] = [];
let readyEditor: Editor | null = null;

function createEditor(blocks: readonly TestBlock[]): Editor {
  const editor = new Editor({
    extensions: [Document.extend({ content: 'rootBlock+' }), Root, Base, Text, RevisionMark],
    content: documentJson(blocks),
  });
  editors.push(editor);
  return editor;
}

async function openDocument(editor: Editor, blocks: readonly TestBlock[]): Promise<void> {
  gateway.read.mockResolvedValueOnce({ success: true, data: snapshotOf(blocks) });
  const fileStore = useFileStore();
  const session = beginMarkdownDocumentSession(editor, 'doc-a', {
    setDirty: dirty => fileStore.setDirty(dirty),
    reportError: () => {},
  });
  await loadMarkdownDocumentSession(editor, session);
  fileStore.setFilePath('doc-a', '冲突测试.md');
}

function replaceBlockText(editor: Editor, index: number, text: string): void {
  let from = 2;
  for (let current = 0; current < index; current++) from += editor.state.doc.child(current).nodeSize;
  const inner = editor.state.doc.child(index).child(0);
  editor.view.dispatch(editor.state.tr.insertText(text, from, from + inner.content.size));
}

function replaceBlocks(editor: Editor, blocks: readonly TestBlock[]): void {
  const next = editor.schema.nodeFromJSON(documentJson(blocks));
  editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, next.content));
}

function appendBlock(editor: Editor, block: TestBlock): void {
  const node = editor.schema.nodeFromJSON(documentJson([block]).content![0]);
  editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, node));
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  registerMarkdownDocumentEditorRuntimePort({
    getReadyEditor: () => readyEditor,
    waitForReadyEditor: async () => {
      if (!readyEditor) throw new Error('测试编辑器尚未就绪');
      return readyEditor;
    },
  });
});

afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  readyEditor = null;
  vi.restoreAllMocks();
});

describe('Markdown 保存冲突提示', () => {
  it('本地和远端改了同一段时提示冲突文案，本地内容仍在且仍未保存', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const baseline = [{ id: 'b1', text: '原文' }];
    const editor = createEditor(baseline);
    readyEditor = editor;
    await openDocument(editor, baseline);
    replaceBlockText(editor, 0, '本地修改');
    const fileStore = useFileStore();
    fileStore.setDirty(true);
    gateway.read.mockResolvedValueOnce({ success: true, data: snapshotOf([{ id: 'b1', text: '远端修改' }], 2) });

    const saved = await markdownHandler.save!({ reason: 'auto', session: { documentId: 'doc-a', type: 'markdown' } });

    expect(saved).toBe(false);
    expect(editor.state.doc.textContent).toBe('本地修改');
    expect(fileStore.isDirty).toBe(true);
    expect(gateway.commit).not.toHaveBeenCalled();
    expect(gateway.edit).not.toHaveBeenCalled();
    expect(useNotificationStore().visible.map(item => item.message)).toContain(
      '本地编辑与远端修改重叠，已保留本地内容，请先处理冲突。',
    );
    expect(errorLog).toHaveBeenCalled();
  });

  it('两边都调整段落顺序时提示并发重排冲突，本地顺序仍在且仍未保存', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const baseline = [
      { id: 'a', text: '第一段' },
      { id: 'b', text: '第二段' },
      { id: 'c', text: '第三段' },
    ];
    const editor = createEditor(baseline);
    readyEditor = editor;
    await openDocument(editor, baseline);
    replaceBlocks(editor, [baseline[1]!, baseline[0]!, baseline[2]!]);
    const fileStore = useFileStore();
    fileStore.setDirty(true);
    gateway.read.mockResolvedValueOnce({
      success: true,
      data: snapshotOf([baseline[0]!, baseline[2]!, baseline[1]!], 2),
    });

    const saved = await markdownHandler.save!({ reason: 'auto', session: { documentId: 'doc-a', type: 'markdown' } });

    expect(saved).toBe(false);
    expect(Array.from({ length: editor.state.doc.childCount }, (_, index) => editor.state.doc.child(index).attrs.id))
      .toEqual(['b', 'a', 'c']);
    expect(fileStore.isDirty).toBe(true);
    expect(useNotificationStore().visible.map(item => item.message)).toContain(
      '文档发生并发重排，已保留本地内容，请先处理冲突。',
    );
  });

  it('新增块身份冲突的提示不显示内部编号，编号只留给日志', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const baseline = [{ id: 'base', text: '原文' }];
    const editor = createEditor(baseline);
    readyEditor = editor;
    await openDocument(editor, baseline);
    appendBlock(editor, { id: 'internal-added-block-42', text: '本地新增' });
    useFileStore().setDirty(true);
    gateway.read.mockResolvedValueOnce({
      success: true,
      data: snapshotOf([baseline[0]!, { id: 'internal-added-block-42', text: '远端新增' }], 2),
    });

    const saved = await markdownHandler.save!({ reason: 'auto', session: { documentId: 'doc-a', type: 'markdown' } });

    expect(saved).toBe(false);
    expect(editor.state.doc.textContent).toContain('本地新增');
    const messages = useNotificationStore().visible.map(item => item.message);
    expect(messages).toContain('本地编辑与远端修改重叠，已保留本地内容，请先处理冲突。');
    expect(messages.every(message => !message.includes('internal-added-block-42'))).toBe(true);
    const logged = errorLog.mock.calls.flat().find(
      argument => argument instanceof Error && argument.message.includes('internal-added-block-42'),
    );
    expect(logged).toBeInstanceOf(Error);
  });
});
