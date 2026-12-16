// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import type { MarkdownBlockExtractionPreview, MarkdownBlockExtractionResult } from '@app/schemas';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import { createNoteExtraction } from '../orchestration/noteExtraction';
import { closeNoteExtraction, noteExtractionDialogState as dialog, setNoteExtractionName } from '../store/noteExtractionDialogStore';
import type { NoteExtractionPort } from '../definitions/noteExtraction';

const Root = Node.create({ name: 'rootBlock', group: 'block', content: 'paragraph',
  addAttributes: () => ({ id: { default: null } }),
  parseHTML: () => [{ tag: 'section' }], renderHTML: ({ HTMLAttributes }) => ['section', HTMLAttributes, 0] });

const editors: Editor[] = [];
function createEditor(texts: string[]): Editor {
  const editor = new Editor({
    extensions: [Document.extend({ content: 'rootBlock+' }), Root, Paragraph, Text],
    content: { type: 'doc', content: texts.map((text, index) => ({
      type: 'rootBlock', attrs: { id: `root-${index}` }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    })) },
  });
  editors.push(editor);
  return editor;
}

function ready(versionNumber: number, overrides: Partial<Extract<MarkdownBlockExtractionPreview, { status: 'ready' }>> = {}): MarkdownBlockExtractionPreview {
  return {
    status: 'ready', kind: 'section', label: '背景', endBefore: '结论', blockCount: 3, subsections: [],
    suggestedName: '背景', referenceCount: 1, annotationCount: 0,
    expectedVersionNumber: versionNumber, expectedPending: [], ...overrides,
  };
}

const message: EditorMessageResolver = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

function setup(previews: MarkdownBlockExtractionPreview[], results: MarkdownBlockExtractionResult[]) {
  const calls: string[] = [];
  const port = {
    preview: vi.fn<NoteExtractionPort['preview']>(async () => { calls.push('preview'); return previews.shift() ?? { status: 'unavailable' }; }),
    extract: vi.fn<NoteExtractionPort['extract']>(async () => { calls.push('extract'); return results.shift() ?? { status: 'unavailable' }; }),
    listFolders: vi.fn<NoteExtractionPort['listFolders']>(async () => ({
      folders: [{ id: 'folder-a', name: '调研', parentId: null }, { id: 'folder-b', name: '访谈', parentId: 'folder-a' }],
      documentParentId: 'folder-b',
    })),
  } satisfies NoteExtractionPort;
  const notify = vi.fn();
  const save = vi.fn(async () => { calls.push('save'); });
  const refresh = vi.fn(async () => { calls.push('refresh'); });
  const extraction = createNoteExtraction({ port, projectId: () => 'project-1', save, refresh, notify, message });
  const editor = createEditor(['背景', '正文', '结论']);
  const open = () => extraction.open(editor, 'doc-1', 0, editor.state.doc.child(0));
  return { port, notify, save, refresh, extraction, editor, open, calls };
}

afterEach(() => {
  closeNoteExtraction();
  editors.splice(0).forEach(editor => editor.destroy());
});

describe('抽成新笔记的对话框流程', () => {
  it('原文保存失败时保留提示，不读取旧正文做预览', async () => {
    const { port, notify, save, open } = setup([], []);
    save.mockRejectedValueOnce(new Error('commit failed'));
    await open();
    expect(port.preview).not.toHaveBeenCalled();
    expect(dialog.visible).toBe(false);
    expect(notify).toHaveBeenCalledExactlyOnceWith('editor.shortcuts.save.unexpectedError', 'error', { recoveryKey: 'document.save:doc-1' });
  });

  it('先保存再预览，默认放在原文所在文件夹；确认后按预览时的版本抽出，装回原文并提示', async () => {
    const { port, notify, refresh, extraction, open, calls } = setup([ready(4)], [{ status: 'extracted', documentId: 'note-1' }]);
    await open();

    expect(calls).toEqual(['save', 'preview']);
    expect(dialog).toMatchObject({ visible: true, name: '背景', folderId: 'folder-b', keep: 'reference', error: null });
    expect(dialog.folders.map(folder => folder.id)).toEqual(['folder-a', 'folder-b']);

    setNoteExtractionName('  项目背景 ');
    await extraction.submit();

    expect(port.extract).toHaveBeenCalledWith({
      projectId: 'project-1', documentId: 'doc-1', blockId: 'root-0', name: '项目背景',
      parentFolderId: 'folder-b', keep: 'reference', expectedVersionNumber: 4, expectedPending: [],
    });
    // 抽出前再保存一次：对话框打开期间的输入也要算进去。
    expect(calls).toEqual(['save', 'preview', 'save', 'extract', 'refresh']);
    expect(refresh).toHaveBeenCalledOnce();
    expect(dialog.visible).toBe(false);
    expect(notify).toHaveBeenCalledWith('editor.noteExtraction.extracted {"name":"项目背景"}', 'success');
  });

  it('预览之后原文被改过：按最新内容重新预览、留在对话框，下次确认带新版本', async () => {
    const { port, extraction, open } = setup(
      [ready(4), ready(5, { blockCount: 4 })],
      [{ status: 'changed' }, { status: 'extracted', documentId: 'note-1' }],
    );
    await open();
    await extraction.submit();

    expect(dialog).toMatchObject({ visible: true, notice: 'editor.noteExtraction.changed', saving: false });
    expect(dialog.preview?.blockCount).toBe(4);

    await extraction.submit();
    expect(port.extract).toHaveBeenLastCalledWith(expect.objectContaining({ expectedVersionNumber: 5 }));
    expect(dialog.visible).toBe(false);
  });

  it('重名或文件夹已删除时留在对话框说明原因；文件夹列表按最新的换回原文所在位置', async () => {
    const { port, extraction, open } = setup([ready(1)], [{ status: 'name_taken' }, { status: 'folder_unavailable' }]);
    await open();

    await extraction.submit();
    expect(dialog).toMatchObject({ visible: true, error: 'editor.noteExtraction.nameTaken' });

    port.listFolders.mockResolvedValueOnce({ folders: [{ id: 'folder-a', name: '调研', parentId: null }], documentParentId: null });
    await extraction.submit();
    expect(dialog).toMatchObject({ visible: true, error: 'editor.noteExtraction.folderUnavailable', folderId: null });
    expect(dialog.folders.map(folder => folder.id)).toEqual(['folder-a']);
  });

  it('不能抽时不打开对话框，只提示原因', async () => {
    const { notify, open } = setup([{ status: 'blocked', blocker: { reason: 'referencing_pending_revision', documentId: 'doc-2', title: '周报' } }], []);
    await open();

    expect(dialog.visible).toBe(false);
    expect(notify).toHaveBeenCalledWith('editor.noteExtraction.blocked.referencingPendingRevision {"title":"周报"}', 'warning');
  });

  it('抽出进行中再次确认不会再发一次', async () => {
    const { port, extraction, open } = setup([ready(1)], [{ status: 'extracted', documentId: 'note-1' }]);
    await open();

    await Promise.all([extraction.submit(), extraction.submit()]);
    expect(port.extract).toHaveBeenCalledOnce();
  });

  it('名称为空时不发请求', async () => {
    const { port, extraction, open } = setup([ready(1)], []);
    await open();
    setNoteExtractionName('   ');

    await extraction.submit();
    expect(port.extract).not.toHaveBeenCalled();
    expect(dialog.error).toBe('editor.noteExtraction.nameRequired');
  });

  it('预览返回前已取消：不再弹出对话框', async () => {
    const { extraction, open } = setup([ready(1)], []);
    const opening = open();
    extraction.cancel();
    await opening;

    expect(dialog.visible).toBe(false);
  });
});
