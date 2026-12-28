// @vitest-environment jsdom
import { shallowRef } from 'vue';
import { useDocumentRevisionToolbar } from '../../Revision/ui/useDocumentRevisionToolbar';
import { stripRevisionProjection } from '../../Revision/functions/revisionProjectionBaseline';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Mark, Node, type JSONContent } from '@tiptap/core';
import { Editor } from '@tiptap/vue-3';
import { loadParsedDocumentAtomically } from '../../../services/editorDocumentStateLoader';
import { createRenderVirtualizationPlugin, getRenderVirtualizationState, prepareInitialRenderVirtualizationState } from '../../RenderVirtualization/state/renderVirtualizationPlugin';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { RevisionMark } from '../../../extensions/revision/RevisionMark';
import { useRevisionStore } from '../../Revision/runtime';
import { readSnapshot } from '../orchestration/openingSnapshot';
import { startMarkdownOpeningRead, invalidateMarkdownOpeningRead } from '../opening';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession, refreshMarkdownDocumentSession, saveMarkdownDocumentSession, syncMarkdownDocumentSession, closeMarkdownDocumentSession } from '../index';
import { setFlag } from '../../../ui/services/editorFeatureFlags';
import { createMarkdownAnnotation, type MarkdownRevisionCommit, type MarkdownRevisionSnapshot } from '@app/schemas';
import { readOpenedComments } from '../../Annotation/runtime';
import { useBlockHistoryState } from '../../BlockHistory/store/useBlockHistoryStore';

const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn(), edit: vi.fn(), dirty: vi.fn(), report: vi.fn(), recovered: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {
  'read-document': mocks.read, 'commit-markdown-revision': mocks.commit, commitMarkdownRootEdit: mocks.edit,
} }));
// jsdom 不提供 WASM URL 服务，使用同一解析器的正式 Node 加载端口，后续投影仍走真实实现。
vi.mock('../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});
const presentationMarks = ['textColor', 'textHighlight'].map(name => Mark.create({ name,
  addAttributes: () => ({ color: { default: null } }),
  parseHTML: () => [{ tag: 'span' }], renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0] }));
const Bold = Mark.create({ name: 'bold', parseHTML: () => [{ tag: 'strong' }], renderHTML: () => ['strong', 0] });
const Root = Node.create({ name: 'rootBlock', group: 'block', content: '(baseBlock|table)',
  addAttributes: () => ({ id: { default: null }, annotations: { default: [] } }),
  parseHTML: () => [{ tag: 'section' }], renderHTML: ({ HTMLAttributes }) => ['section', HTMLAttributes, 0] });
const Base = Paragraph.extend({ name: 'baseBlock', addAttributes: () => ({ id: { default: null } }) });
const tableNodes = [
  { name: 'table', content: 'tableRow+', tag: 'table' },
  { name: 'tableRow', content: '(tableCell|tableHeader)+', tag: 'tr' },
  { name: 'tableCell', content: 'tableCellContentBlock+', tag: 'td' },
  { name: 'tableHeader', content: 'tableCellContentBlock+', tag: 'th' },
  { name: 'tableCellContentBlock', content: 'inline*', tag: 'p' },
].map(({ name, content, tag }) => Node.create({ name, content,
  addAttributes: () => ({ id: { default: null } }),
  parseHTML: () => [{ tag }], renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0] }));
const doc = (texts: string[]): JSONContent => ({ type: 'doc', content: texts.map((text, index) => ({
  type: 'rootBlock', attrs: { id: `b${index}` }, content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: [{ type: 'text', text }] }],
})) });
const pending = (text: string, count = 1, revision = 1): MarkdownRevisionSnapshot['pendingRevisions'] => Array.from({ length: count }, (_, index) => ({
  id: `p${index}`, revision, blockId: `b${index}`, newMarkdown: text, source: 'ai', operation: 'update',
  metaJson: null, createdAt: 1, updatedAt: revision,
}));
function snapshot(texts: string[], revisions = pending('suggestion'), versionNumber = 1): MarkdownRevisionSnapshot {
  return { content: doc(texts), pendingRevisions: revisions, versionNumber };
}
const editors: Editor[] = [];
function createEditor() {
  const editor = new Editor({ extensions: [Document.extend({ content: 'rootBlock+' }), Root, Base, Text, Bold, ...presentationMarks, RevisionMark, ...tableNodes], content: doc(['initial']) });
  editors.push(editor); return editor;
}
async function open(editor: Editor, data: MarkdownRevisionSnapshot, documentId = 'doc-a') {
  mocks.read.mockResolvedValueOnce({ success: true, data });
  const session = beginMarkdownDocumentSession(editor, documentId, {
    setDirty: mocks.dirty, reportError: mocks.report, onOperationSucceeded: mocks.recovered,
  });
  await loadMarkdownDocumentSession(editor, session); return session;
}
function editBlock(editor: Editor, blockIndex: number, text: string) {
  let from = 2;
  for (let index = 0; index < blockIndex; index++) from += editor.state.doc.child(index).nodeSize;
  const inner = editor.state.doc.child(blockIndex).child(0);
  editor.view.dispatch(editor.state.tr.insertText(text, from, from + inner.content.size));
}
beforeEach(() => { vi.clearAllMocks(); setFlag('deferPendingProjectionForLargeDocuments', true); });
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); });

it('打开时同名旧导航的失败不串入新会话，新外壳只消费当前导航的一次读取', async () => {
  const editor = createEditor();
  const old = new AbortController();
  mocks.read.mockRejectedValueOnce(new Error('旧导航读取失败'));
  const releaseOld = startMarkdownOpeningRead('doc-a', old.signal);
  old.abort();
  const current = new AbortController();
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['新版本'], []) });
  const release = startMarkdownOpeningRead('doc-a', current.signal);
  releaseOld();
  invalidateMarkdownOpeningRead('doc-b');
  const session = beginMarkdownDocumentSession(editor, 'doc-a', { setDirty: mocks.dirty, reportError: mocks.report });
  await loadMarkdownDocumentSession(editor, session, undefined, current.signal);
  release();
  expect(editor.state.doc.textContent).toBe('新版本');
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it('外壳挂载期间目标被更新就重读，数据库失败交给打开方处理', async () => {
  const editor = createEditor();
  const { signal } = new AbortController();
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['过期'], []) });
  const release = startMarkdownOpeningRead('doc-a', signal);
  invalidateMarkdownOpeningRead('doc-a');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['外部更新'], [], 2) });
  const session = beginMarkdownDocumentSession(editor, 'doc-a', { setDirty: mocks.dirty, reportError: mocks.report });
  await loadMarkdownDocumentSession(editor, session, undefined, signal);
  release();
  expect(editor.state.doc.textContent).toBe('外部更新');
  const next = new AbortController();
  mocks.read.mockRejectedValueOnce(new Error('读取失败'));
  const finish = startMarkdownOpeningRead('doc-b', next.signal);
  const failed = beginMarkdownDocumentSession(editor, 'doc-b', { setDirty: mocks.dirty, reportError: mocks.report });
  await expect(loadMarkdownDocumentSession(editor, failed, undefined, next.signal)).rejects.toThrow('读取失败');
  finish();
  expect(mocks.read).toHaveBeenCalledTimes(3);
});

it('打开方已经在等待数据库时，仍能丢弃外部更新之前的旧结果', async () => {
  const { signal } = new AbortController();
  let finish: (data: unknown) => void = () => {};
  mocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const release = startMarkdownOpeningRead('doc-a', signal);
  const pendingRead = readSnapshot('doc-a', signal);
  invalidateMarkdownOpeningRead('doc-a');
  const latest = snapshot(['外部更新'], [], 2);
  mocks.read.mockResolvedValueOnce({ success: true, data: latest });
  finish({ success: true, data: snapshot(['过期'], []) });
  await expect(pendingRead).resolves.toEqual(latest);
  release();
});

it('同一份校验后的正文可共享到首帧，编辑只替换修改过的段落，基线不跟着改变', async () => {
  const editor = createEditor();
  const session = await open(editor, snapshot(['未改动', '原文'], []));
  const initial = editor.state.doc;
  expect(session.snapshot?.baseline).toBe(initial);
  editBlock(editor, 1, '新草稿');
  expect(initial.child(1).textContent).toBe('原文');
  expect(editor.state.doc.child(1).textContent).toBe('新草稿');
  expect(editor.state.doc.child(0)).toBe(initial.child(0));
  expect(session.snapshot?.baseline).toBe(initial);
});

it('长文保存只传修改块，保留在途输入，跳过自己的通知并同步其他同版本通知', async () => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原文' + i);
  const session = await open(editor, snapshot(lines, []));
  editBlock(editor, 1499, '文末改动');
  editBlock(editor, 728, '提交稿');
  const last = editor.state.doc.child(1499);
  const saved = editor.state.doc.child(728);
  mocks.edit.mockImplementationOnce(() => {
    editBlock(editor, 728, '在途输入');
    return { success: true, data: { status: 'saved', versionNumber: 2, mutationId: 'own', roots: [saved.toJSON(), last.toJSON()] } };
  });
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.edit).toHaveBeenCalledOnce();
  expect(mocks.edit).toHaveBeenCalledWith({ documentId: 'doc-a', expectedVersionNumber: 1, edits: [
    { rootIndex: 728, before: expect.objectContaining({ attrs: expect.objectContaining({ id: 'b728' }) }), after: saved.toJSON() },
    { rootIndex: 1499, before: expect.objectContaining({ attrs: expect.objectContaining({ id: 'b1499' }) }), after: last.toJSON() },
  ] });
  expect(session.snapshot?.baseline.child(1499)).toBe(last);
  expect(session.snapshot?.baseline.child(728).textContent).toBe('提交稿');
  expect(editor.state.doc.child(728).textContent).toBe('在途输入');
  expect(mocks.dirty).toHaveBeenLastCalledWith(true);
  await refreshMarkdownDocumentSession(editor, 'doc-a', 'own');
  expect(mocks.read).toHaveBeenCalledTimes(1);
  lines[728] = '提交稿';
  lines[1499] = '文末改动';
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(lines, [], 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a', 'other');
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it('原位保存核对回执顺序，规范化的两块一起推进且保留其他段的新输入', async () => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原文' + i);
  const session = await open(editor, snapshot(lines, []));
  editBlock(editor, 0, '开头');
  editBlock(editor, 1499, '结尾');
  const first = editor.state.doc.child(0);
  const last = editor.state.doc.child(1499);
  const reply = { status: 'saved', versionNumber: 2, mutationId: 'save' };
  mocks.edit.mockResolvedValueOnce({ success: true, data: { ...reply, roots: [last.toJSON(), first.toJSON()] } });
  await expect(saveMarkdownDocumentSession(editor, 'doc-a')).rejects.toThrow('身份不匹配');
  expect(session.snapshot?.versionNumber).toBe(1);
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(editor.state.doc.child(0)).toBe(first);

  const annotation = (id: string) => createMarkdownAnnotation({
    id, content: '校对', author: '我', timestamp: '2026-12-01T00:00:00Z', meta: { source: 'manual' },
  });
  const normalized = (root: typeof first, id: string) => ({
    ...root.toJSON(), attrs: { ...root.attrs, annotations: [annotation(id)] },
  });
  mocks.edit.mockImplementationOnce(() => {
    editBlock(editor, 2, '在途');
    return { success: true, data: { ...reply, roots: [normalized(first, 'a'), normalized(last, 'b')] } };
  });
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(session.snapshot?.baseline.child(0).attrs.annotations).toEqual([annotation('a')]);
  expect(editor.state.doc.child(1499).attrs.annotations).toEqual([annotation('b')]);
  expect(session.snapshot?.baseline.child(2).textContent).toBe('原文2');
  expect(editor.state.doc.child(2).textContent).toBe('在途');
  expect(mocks.dirty).toHaveBeenLastCalledWith(true);
});

it.each([1, 2])('长文修改 %i 处，累计超出请求预算时仍通过完整合并保存', async count => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原文' + i);
  const session = await open(editor, snapshot(lines, []));
  const largeText = 'x'.repeat(140 * 1024 / count);
  for (let i = 1; i <= count; i++) editBlock(editor, i, largeText);
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(lines, [], 2) });
  mocks.commit.mockImplementationOnce((input: MarkdownRevisionCommit) => ({
    success: true,
    data: { versionNumber: 3, pendingRevisions: [], content: input.baseline },
  }));

  await saveMarkdownDocumentSession(editor, 'doc-a');

  expect(mocks.edit).not.toHaveBeenCalled();
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  expect(session.snapshot?.versionNumber).toBe(3);
  for (let i = 1; i <= count; i++) expect(editor.state.doc.child(i).textContent).toBe(largeText);
});

it('长文提交失败不回退重写，明确过期才读取并合并远端改动', async () => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原文' + i);
  const session = await open(editor, snapshot(lines, []));
  editBlock(editor, 5, '本地');
  mocks.edit.mockResolvedValueOnce({ success: false, error: '写入失败' });
  await expect(saveMarkdownDocumentSession(editor, 'doc-a')).rejects.toThrow('写入失败');
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(session.snapshot?.versionNumber).toBe(1);
  expect(editor.state.doc.child(5).textContent).toBe('本地');
  mocks.edit.mockResolvedValueOnce({ success: true, data: { status: 'stale' } });
  lines[9] = '远端';
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(lines, [], 2) });
  mocks.commit.mockImplementationOnce((input: MarkdownRevisionCommit) => ({
    success: true, data: { versionNumber: 3, pendingRevisions: [], content: input.baseline },
  }));
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.child(9).textContent).toBe('远端');
  expect(editor.state.doc.child(5).textContent).toBe('本地');
  expect(session.snapshot?.versionNumber).toBe(3);
});

describe('审阅批注落库后的同步与保存', () => {
  const timestamp = '2026-12-01T00:00:00Z';
  const original = createMarkdownAnnotation({ id: 'a', content: '原批注', author: '我', timestamp, meta: { source: 'manual' } });
  const review = createMarkdownAnnotation({ id: 'b', content: '审阅建议', author: '审阅者', timestamp, meta: { source: 'review' } });
  /** 两段正文，批注都在第一段。 */
  const annotated = (annotations: typeof original[]) => ({ type: 'doc', content: doc(['正文', '后文']).content?.map((block, index) => ({
    ...block, attrs: { ...block.attrs, annotations: index === 0 ? annotations : [] },
  })) });

  /** 打开只有原批注的第 1 版，数据库随后写入审阅批注成为第 2 版；save 走正式保存并返回落库正文。 */
  async function setup() {
    const editor = createEditor();
    let saved: MarkdownRevisionSnapshot = { content: annotated([original]), pendingRevisions: [], versionNumber: 1 };
    await open(editor, saved);
    const opened = readOpenedComments(editor);
    if (!opened) throw new Error('正文打开后没有登记评论');
    saved = { ...saved, content: annotated([original, review]), versionNumber: 2 };
    const sync = () => {
      mocks.read.mockResolvedValueOnce({ success: true, data: saved });
      return syncMarkdownDocumentSession(editor, 'doc-a');
    };
    const save = async () => {
      mocks.read.mockResolvedValueOnce({ success: true, data: saved });
      mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => {
        expect(request.expectedVersionNumber).toBe(2);
        saved = { ...saved, content: request.baseline, versionNumber: 3 };
        return { success: true, data: saved };
      });
      await saveMarkdownDocumentSession(editor, 'doc-a');
      expect(mocks.dirty).toHaveBeenLastCalledWith(false);
      const reopened = createEditor();
      await open(reopened, saved);
      return reopened.state.doc;
    };
    return { editor, opened, comments: opened.controller, sync, save };
  }
  const deleteFirstBlock = (editor: Editor) => editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.child(0).nodeSize));

  it('追加批注时保留草稿与未保存正文，随后编辑同段并保存，两条批注都在', async () => {
    const { editor, opened, comments, sync, save } = await setup();
    opened.startDraft({ blockId: 'b0' });
    opened.writeDraft('批注草稿');
    editBlock(editor, 1, '未保存的后文');
    expect(await sync()).toBe(2);
    expect(mocks.dirty).toHaveBeenLastCalledWith(true);
    expect(opened.draft.value).toMatchObject({ blockId: 'b0', body: '批注草稿' });
    expect(comments.threads.value.map(({ body }) => body)).toEqual(['原批注', '审阅建议']);
    editBlock(editor, 0, '修改后的正文');
    const document = await save();
    expect(document.child(0).textContent).toBe('修改后的正文');
    expect(document.child(1).textContent).toBe('未保存的后文');
    expect(document.child(0).attrs.annotations).toEqual([original, review]);
  });

  it('同步后删除审阅批注，保存时不会被数据库版本带回来', async () => {
    const { comments, sync, save } = await setup();
    await sync();
    await comments.remove('b');
    expect((await save()).child(0).attrs.annotations).toEqual([original]);
  });

  it('同步后删除被批注的段落，可以正常保存', async () => {
    const { editor, sync, save } = await setup();
    await sync();
    deleteFirstBlock(editor);
    expect((await save()).textContent).toBe('后文');
  });

  it('同步前段落已被用户删除，只放弃该段批注并可以正常保存', async () => {
    const { editor, sync, save } = await setup();
    deleteFirstBlock(editor);
    expect(await sync()).toBe(2);
    expect((await save()).textContent).toBe('后文');
  });

  it('保存早于同步时，同样接收审阅批注并保留草稿；段落已被删除也能保存', async () => {
    const first = await setup();
    first.opened.startDraft({ blockId: 'b0' });
    first.opened.writeDraft('批注草稿');
    editBlock(first.editor, 1, '未保存的后文');
    const document = await first.save();
    expect(document.child(0).attrs.annotations).toEqual([original, review]);
    expect(document.child(1).textContent).toBe('未保存的后文');
    expect(first.opened.draft.value).toMatchObject({ blockId: 'b0', body: '批注草稿' });

    const second = await setup();
    deleteFirstBlock(second.editor);
    expect((await second.save()).textContent).toBe('后文');
  });

  it('远端把批注插在旧批注之前时保持远端顺序，不产生未保存状态', async () => {
    const editor = createEditor();
    await open(editor, { content: annotated([original]), pendingRevisions: [], versionNumber: 1 });
    mocks.read.mockResolvedValueOnce({ success: true, data: { content: annotated([review, original]), pendingRevisions: [], versionNumber: 2 } });
    await syncMarkdownDocumentSession(editor, 'doc-a');
    expect(editor.state.doc.child(0).attrs.annotations).toEqual([review, original]);
    expect(mocks.dirty).toHaveBeenLastCalledWith(false);
  });

  it('有待处理修订时收到批注，接受修订仍提交原始提议，不当成用户改过正文', async () => {
    const editor = createEditor();
    const revisions = pending('[链接](https://example.com)');
    await open(editor, { content: annotated([original]), pendingRevisions: revisions, versionNumber: 1 });
    mocks.read.mockResolvedValueOnce({ success: true, data: { content: annotated([original, review]), pendingRevisions: revisions, versionNumber: 2 } });
    await syncMarkdownDocumentSession(editor, 'doc-a');
    expect(mocks.dirty).toHaveBeenLastCalledWith(false);
    mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => {
      expect(request).toMatchObject({ expectedVersionNumber: 2, decision: { mode: 'accept' } });
      expect(request.decision).not.toHaveProperty('mergedBlockIds');
      expect(editor.schema.nodeFromJSON(request.baseline).child(0).attrs.annotations).toEqual([original, review]);
      return { success: true, data: { content: request.baseline, pendingRevisions: [], versionNumber: 3 } };
    });
    await useRevisionStore(editor).acceptAllRevisionsInDocument();
    expect(mocks.commit).toHaveBeenCalledOnce();
  });

  it('同步前用户删掉的旧批注不会随新批注回来', async () => {
    const { comments, sync, save } = await setup();
    await comments.remove('a');
    await sync();
    expect((await save()).child(0).attrs.annotations).toEqual([review]);
  });
});

it('切换到零 Pending 文档会清空计数、缓存和行内投影', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline']));
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(1);
  await open(editor, snapshot(['clean B'], []), 'doc-b');
  expect(editor.state.doc.textContent).toBe('clean B');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
  expect(JSON.stringify(editor.getJSON())).not.toContain('revisionMark');
});

it('滚动展开短文字修订时不打断输入，复杂批次仍临时锁定并在结束后恢复', async () => {
  const editor = createEditor();
  const suggestions = pending('新文字', 100).map(dto => ({
    ...dto, metaJson: JSON.stringify({ listSeparatorBefore: null, operation: 'update', toolName: 'write_file' }),
  }));
  await open(editor, snapshot(Array.from({ length: 100 }, () => '正文'), [
    ...suggestions.slice(0, 99), { ...suggestions[99], newMarkdown: '**加粗**' },
  ]));
  const revision = useRevisionStore(editor);
  const editable = vi.spyOn(editor, 'setEditable');
  const result = await revision.projectPendingRevisionsForBlocks(['b1', 'b3', 'b1']);
  expect(result.projectedCount).toBe(2);
  expect(editable).not.toHaveBeenCalled();
  expect(stripRevisionProjection(editor.state.doc.child(3), 'preview')?.textContent).toBe('新文字');
  expect(revision.readBaseline().child(3).textContent).toBe('正文');
  expect(mocks.dirty).not.toHaveBeenCalledWith(true);
  await revision.projectPendingRevisionsForBlocks(['b2', 'b99']);
  expect(editable.mock.calls.map(([value]) => value)).toEqual([false, true]);
  expect(editor.isEditable).toBe(true);
  expect(stripRevisionProjection(editor.state.doc.child(99), 'preview')?.textContent).toBe('加粗');
  editBlock(editor, 0, '用户输入');
  expect(revision.readBaseline().child(0).textContent).toContain('用户输入');
});

it('长文跨窗口统计等最后一块展开，屏外失败与换文也同步到工具栏', async () => {
  const editor = createEditor();
  const proposals = pending('甲乙', 260);
  await open(editor, snapshot(Array.from({ length: 260 }, () => '甲'), proposals));
  const revision = useRevisionStore(editor);
  const toolbar = useDocumentRevisionToolbar({ editor: shallowRef(editor) });
  expect(toolbar.isPendingProjectionDeferred.value).toBe(true);
  await revision.projectPendingRevisionsForBlocks(proposals.slice(1).map(dto => dto.blockId));
  expect(toolbar.globalRevisionStats.value).toEqual({ insertCount: 0, deleteCount: 0 });
  await revision.projectPendingRevisionsForBlocks(['b0']);
  expect(toolbar.isPendingProjectionDeferred.value).toBe(false);
  expect(toolbar.globalRevisionStats.value).toEqual({ insertCount: 260, deleteCount: 0 });
  expect(toolbar.hasPendingProjectionFailure.value).toBe(false);

  await open(editor, snapshot(['甲'], pending('乙', 260)), 'doc-b');
  await useRevisionStore(editor).projectPendingRevisionsForBlocks(['b259']);
  expect(toolbar.hasPendingProjectionFailure.value).toBe(true);
  expect(toolbar.globalRevisionStats.value).toEqual({ insertCount: 0, deleteCount: 0 });
  await open(editor, snapshot(['丙'], []), 'doc-c');
  expect(toolbar.hasPendingProjectionFailure.value).toBe(false);
  expect(toolbar.pendingRevisionBlockCount.value).toBe(0);
});

it.each([
  { mode: '纯文字', count: 16 },
  { mode: '混排', count: 8 },
  { mode: '拖选', count: 8 },
])('滚动换窗时按文字内容和当前选区展开修订：$mode', async ({ mode, count }) => {
  const editor = createEditor();
  const proposals = pending('再次复核', 16);
  if (mode === '混排') proposals[15].newMarkdown = '**加粗提议**';
  const texts = Array.from({ length: 1500 }, () => '初次复核');
  await open(editor, snapshot(texts, proposals));
  const revision = useRevisionStore(editor);
  const ids = proposals.map(row => row.blockId);
  if (mode === '拖选') editor.commands.setTextSelection({ from: 2, to: 4 });
  const center = ids.slice(4, 12);
  const result = await revision.projectPendingRevisionsForBlocks(center, ids);

  expect(result.projectedCount).toBe(count);
  expect(revision.getCanonicalSession('b4')?.projection).toBe('ready');
  expect(revision.getCanonicalSession('b15')?.projection).toBe(count === 16 ? 'ready' : 'deferred');
  expect(editor.isEditable).toBe(true);
  expect(revision.readBaseline().textContent).toBe(texts.join(''));
  expect(revision.canonicalPendingBlockCount.value).toBe(16);
});

it('同一 Pending 的 revision 更新后重新投影，并保留 ID', async () => {
  const editor = createEditor();
  const texts = Array.from({ length: 100 }, () => 'baseline');
  await open(editor, snapshot(texts, pending('first version', 100)));
  const revision = useRevisionStore(editor);
  await revision.projectPendingRevisionsForBlocks(['b0']);
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(texts, pending('second version', 100, 2)) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  await revision.projectPendingRevisionsForBlocks(['b0']);
  expect(stripRevisionProjection(editor.state.doc.child(0), 'preview')?.textContent).toBe('second version');
  expect(revision.getCanonicalSession('b0')).toMatchObject({ pendingId: 'p0', revision: 2 });
  expect(revision.readBaseline().child(0).textContent).toBe('baseline');
});

it('A 刷新响应跨越 A→B→A 后不能安装到新的 A 会话', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['A'], []));
  let finish: (data: unknown) => void = () => {};
  mocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const refreshing = refreshMarkdownDocumentSession(editor, 'doc-a');
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  beginMarkdownDocumentSession(editor, 'doc-b', { setDirty: mocks.dirty, reportError: mocks.report });
  const latest = beginMarkdownDocumentSession(editor, 'doc-a', { setDirty: mocks.dirty, reportError: mocks.report });
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['new A'], []) });
  const opening = loadMarkdownDocumentSession(editor, latest);
  finish({ success: true, data: snapshot(['stale A']) });
  await Promise.all([refreshing, opening]);
  expect(editor.state.doc.textContent).toBe('new A');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
});

it('远端清空 Pending 后，普通编辑和保存不会使旧 Pending 复活', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline']));
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['baseline'], []) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  editBlock(editor, 0, 'local');
  mocks.commit.mockImplementation(async (request: MarkdownRevisionCommit) => ({ success: true,
    data: { content: request.baseline, pendingRevisions: [], versionNumber: 2 } }));
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.commit.mock.calls[0]?.[0].expectedPending).toEqual([]);
  expect(JSON.stringify(editor.getJSON())).not.toContain('revisionMark');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
});

it('长文整篇决定只有基线完全一致才引用库存正文，失败后的输入仍随重试提交', async () => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原文' + i);
  await open(editor, snapshot(lines));
  mocks.commit.mockResolvedValueOnce({ success: false, error: 'stale revision' });
  await expect(useRevisionStore(editor).acceptAllRevisionsInDocument()).rejects.toThrow('stale revision');
  expect(mocks.commit.mock.calls[0]?.[0]).toEqual({
    documentId: 'doc-a', expectedVersionNumber: 1, expectedPending: [{ id: 'p0', revision: 1 }],
    useStoredBaseline: true, acceptJsonBytes: true, decision: { mode: 'accept' },
  });
  expect(editor.isEditable).toBe(true);
  editBlock(editor, 1, '本地新文字');
  mocks.commit.mockResolvedValueOnce({ success: false, error: 'failed again' });
  await expect(useRevisionStore(editor).acceptAllRevisionsInDocument()).rejects.toThrow('failed again');
  expect(JSON.stringify(mocks.commit.mock.calls[1]?.[0].baseline)).toContain('本地新文字');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(1);
});

it('全部接受与本地未保存正文一起提交，失败不清除视图或草稿', async () => {
  const editor = createEditor();
  // 首次提交用前后值核对原位输入，失败重试则携带完整草稿。
  const lines = Array.from({ length: 1500 }, (_, i) => '正文' + i);
  await open(editor, snapshot(lines));
  editBlock(editor, 1, 'local draft');
  mocks.commit.mockResolvedValueOnce({ success: false, error: 'stale revision' });
  await expect(useRevisionStore(editor).acceptAllRevisionsInDocument()).rejects.toThrow('stale revision');
  const request = mocks.commit.mock.calls[0]?.[0];
  expect(request).not.toHaveProperty('baseline');
  expect(request).toMatchObject({
    useStoredBaseline: true, acceptJsonBytes: true, expectedPending: [{ id: 'p0', revision: 1 }],
    baselineEdits: [{ rootIndex: 1,
      before: { content: [{ content: [{ text: '正文1' }] }] },
      after: { content: [{ content: [{ text: 'local draft' }] }] } }],
  });
  expect(editor.state.doc.textContent).toContain('local draft');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(1);
  expect(editor.isEditable).toBe(true);
  expect(mocks.recovered).not.toHaveBeenCalled();
  mocks.commit.mockResolvedValueOnce({ success: true, data: snapshot(['accepted', 'local draft', ...lines.slice(2)], [], 2) });
  await useRevisionStore(editor).acceptAllRevisionsInDocument();
  expect(JSON.stringify(mocks.commit.mock.calls[1]?.[0].baseline)).toContain('local draft');
  expect(mocks.recovered).toHaveBeenCalledWith('commit');
});

it('长文拒绝全部修订同时保留不在提议内的两处新输入', async () => {
  const editor = createEditor();
  const lines = Array.from({ length: 1500 }, (_, i) => '原稿' + i);
  await open(editor, snapshot(lines));
  editBlock(editor, 1499, '文末补充');
  editBlock(editor, 1, '开头补充');
  lines[1] = '开头补充';
  lines[1499] = '文末补充';
  mocks.commit.mockResolvedValueOnce({ success: true, data: snapshot(lines, [], 2) });
  await useRevisionStore(editor).rejectAllRevisionsInDocument();
  expect(mocks.commit).toHaveBeenCalledOnce();
  expect(mocks.commit.mock.calls[0]?.[0]).toMatchObject({
    useStoredBaseline: true, decision: { mode: 'reject' }, baselineEdits: [{ rootIndex: 1 }, { rootIndex: 1499 }],
  });
  expect(editor.state.doc.textContent).toEqual(lines.join(''));
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
});

it('保存被后端以用户可读原因拒绝（如正文里有无法保存的引用）时，原因随错误交给保存入口，草稿保留', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline'], []));
  editBlock(editor, 0, 'local draft');
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['baseline'], []) });
  const userMessage = { key: 'workspace.fileManager.markdown.referenceNotSavable', diagnostic: 'Document reference: target_not_found' };
  mocks.commit.mockResolvedValueOnce({ success: false, error: 'Document reference: target_not_found', userMessage });
  const failure = await saveMarkdownDocumentSession(editor, 'doc-a').catch((error: unknown) => error);
  expect(failure).toMatchObject({ message: 'Document reference: target_not_found', userMessage });
  expect(editor.state.doc.textContent).toBe('local draft');
});

it('输入再还原到等价正文时，自动保存不读写整篇，显式保存仍核对远端', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原稿'], []));
  const original = editor.state.doc;
  editBlock(editor, 0, '改过');
  editBlock(editor, 0, '原稿');
  expect(editor.state.doc).not.toBe(original);
  mocks.read.mockClear();
  mocks.recovered.mockClear();
  await saveMarkdownDocumentSession(editor, 'doc-a', 'if-changed');
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(mocks.edit).not.toHaveBeenCalled();
  expect(mocks.dirty).toHaveBeenLastCalledWith(false);
  expect(mocks.recovered).toHaveBeenCalledWith('save');

  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['远端新版'], [], 2) });
  mocks.commit.mockResolvedValueOnce({ success: true, data: snapshot(['远端新版'], [], 2) });
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.textContent).toBe('远端新版');
});

it('保存失败后即使撤回到旧稿也先核对远端，读取失败不能报告成功', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原稿'], []));
  editBlock(editor, 0, '改过');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['原稿'], []) });
  mocks.commit.mockRejectedValueOnce(new Error('回执中断'));
  await expect(saveMarkdownDocumentSession(editor, 'doc-a', 'if-changed')).rejects.toThrow('回执中断');
  editBlock(editor, 0, '原稿');
  mocks.recovered.mockClear();
  mocks.read.mockRejectedValueOnce(new Error('无法读取'));
  await expect(saveMarkdownDocumentSession(editor, 'doc-a', 'if-changed')).rejects.toThrow('无法读取');
  expect(mocks.recovered).not.toHaveBeenCalled();
});

it('保存进行中撤销后排队的自动保存，按前一次回执推进后的基线提交原稿', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原稿'], []));
  editBlock(editor, 0, '改过');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['原稿'], []) })
    .mockResolvedValueOnce({ success: true, data: snapshot(['改过'], [], 2) });
  let finish: (data: unknown) => void = () => {};
  mocks.commit.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ success: true, data: snapshot(['原稿'], [], 3) });
  const saving = saveMarkdownDocumentSession(editor, 'doc-a', 'if-changed');
  await vi.waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
  editBlock(editor, 0, '原稿');
  const undoing = saveMarkdownDocumentSession(editor, 'doc-a', 'if-changed');
  finish({ success: true, data: snapshot(['改过'], [], 2) });
  await Promise.all([saving, undoing]);
  expect(mocks.commit).toHaveBeenLastCalledWith(expect.objectContaining({
    expectedVersionNumber: 2, baseline: editor.state.doc.toJSON(),
  }));
  expect(editor.state.doc.textContent).toBe('原稿');
  expect(mocks.dirty).toHaveBeenLastCalledWith(false);
});

it('保存期间新输入继续保留，且不会被错误标记为已保存', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline'], []));
  editBlock(editor, 0, 'submitted');
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['baseline'], []) });
  let finish: (data: unknown) => void = () => {};
  mocks.commit.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const saving = saveMarkdownDocumentSession(editor, 'doc-a');
  await vi.waitFor(() => expect(mocks.commit).toHaveBeenCalledOnce());
  editBlock(editor, 0, 'typed during save');
  finish({ success: true, data: snapshot(['submitted'], [], 2) });
  await saving;
  expect(editor.state.doc.textContent).toBe('typed during save');
  expect(mocks.dirty).toHaveBeenLastCalledWith(true);
});

it('刷新保留独立本地编辑，同时接纳远端新增块', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['first', 'second'], []));
  editBlock(editor, 0, 'local');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['first', 'second', 'added'], [], 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.textContent).toBe('localsecondadded');
  expect(mocks.dirty).toHaveBeenLastCalledWith(true);
});

it('同一段落的并发编辑保留本地并报告冲突', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline'], []));
  editBlock(editor, 0, 'local');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['remote'], [], 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.textContent).toBe('local');
  expect(mocks.report).toHaveBeenCalledWith(expect.any(Error), 'refresh');
});

it('刷新读取期间用户在已被远端删除的段落输入，拒绝刷新和覆盖保存', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['开头', '准备删除'], []));
  let finish: (data: unknown) => void = () => {};
  mocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const refreshing = refreshMarkdownDocumentSession(editor, 'doc-a');
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  editBlock(editor, 1, '刚输入的内容');
  const remote = { success: true, data: snapshot(['开头'], [], 2) };
  finish(remote);
  await refreshing;
  expect(mocks.report).toHaveBeenCalledWith(expect.any(Error), 'refresh');
  mocks.read.mockResolvedValueOnce(remote);
  await expect(saveMarkdownDocumentSession(editor, 'doc-a')).rejects.toThrow();
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(editor.state.doc.child(1).textContent).toBe('刚输入的内容');
});

it('远端直接接受旧提议时，独立段落的输入保留，下一次保存基于新版本', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['旧正文', '后文'], pending('提议')));
  editBlock(editor, 1, '未保存的后文');
  const remote = snapshot(['提议', '后文'], [], 2);
  mocks.read.mockResolvedValue({ success: true, data: remote });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.textContent).toBe('提议未保存的后文');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
  expect(mocks.dirty).toHaveBeenLastCalledWith(true);
  mocks.commit.mockResolvedValueOnce({ success: true, data: snapshot(['提议', '未保存的后文'], [], 3) });
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.commit).toHaveBeenCalledWith(expect.objectContaining({
    expectedVersionNumber: 2, expectedPending: [], baseline: editor.state.doc.toJSON(),
  }));
});

it('正在提议新增文字中输入时，远端直接接受不能让用户输入随投影一起消失', async () => {
  setActivePinia(createPinia());
  const editor = createEditor();
  await open(editor, snapshot(['原文'], pending('原文新增文字')));
  editor.view.dispatch(editor.state.tr.insertText('本地输入', 6));
  const draft = editor.state.doc;
  expect(draft.textContent).toContain('本地输入');
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['原文新增文字'], [], 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.eq(draft)).toBe(true);
  // 刷新和保存两处提示都按 userMessage 说明原因和怎么处理。
  const conflict = { userMessage: { key: 'workspace.fileManager.markdown.editedInsertionConflict' } };
  expect(mocks.report).toHaveBeenCalledWith(expect.objectContaining(conflict), 'refresh');
  await expect(saveMarkdownDocumentSession(editor, 'doc-a')).rejects.toMatchObject(conflict);
  expect(mocks.commit).not.toHaveBeenCalled();
});

it('在提议新增文字中输入后，别的段落照常保存，输入留在屏幕上等接受时一起写入', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原文', '后文'], pending('原文新增文字')));
  editor.view.dispatch(editor.state.tr.insertText('本地输入', 6));
  editBlock(editor, 1, '改过的后文');
  const draft = editor.state.doc;
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['原文', '后文'], pending('原文新增文字')) });
  mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => ({ success: true,
    data: { content: request.baseline, pendingRevisions: pending('原文新增文字'), versionNumber: 2 } }));
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.commit).toHaveBeenCalledWith(expect.objectContaining({
    baseline: editor.schema.nodeFromJSON(doc(['原文', '改过的后文'])).toJSON(),
  }));
  expect(editor.state.doc.eq(draft)).toBe(true);
  expect(mocks.report).not.toHaveBeenCalled();
});

it('在提议新增文字中输入后，别处改了其他段落，刷新照常安装，输入留在屏幕上', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原文', '后文'], pending('原文新增文字')));
  editor.view.dispatch(editor.state.tr.insertText('本地输入', 6));
  const edited = editor.state.doc.child(0);
  mocks.read.mockResolvedValue({ success: true, data: snapshot(['原文', '别处改过的后文'], pending('原文新增文字'), 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.report).not.toHaveBeenCalled();
  expect(editor.state.doc.child(0).eq(edited)).toBe(true);
  expect(editor.state.doc.child(1).textContent).toBe('别处改过的后文');
});

it('用户主动接受提议时，新增文字中的输入随决定保存', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['原文'], pending('原文新增文字')));
  editor.view.dispatch(editor.state.tr.insertText('本地输入', 6));
  const edited = editor.state.doc.textContent;
  mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => ({ success: true,
    data: { content: request.baseline, pendingRevisions: [], versionNumber: 2 } }));
  await useRevisionStore(editor).acceptAllRevisionsInDocument();
  expect(mocks.commit).toHaveBeenCalledWith(expect.objectContaining({ decision: { mode: 'accept', mergedBlockIds: ['b0'] } }));
  expect(editor.state.doc.textContent).toBe(edited);
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
});

it('关闭时清除 Pending，旧会话不能再保存到其他文件', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['baseline']));
  await closeMarkdownDocumentSession(editor, 'doc-a');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
  await expect(saveMarkdownDocumentSession(editor, 'doc-a')).rejects.toThrow('会话不匹配');
  expect(mocks.commit).not.toHaveBeenCalled();
});

it('关闭文档会话时释放该文档的块历史状态，不影响其他文档', async () => {
  const editor = createEditor();
  const history = useBlockHistoryState();
  history.setVersions('doc-a', 'b0', []);
  history.setVersions('doc-b', 'b0', []);
  await open(editor, snapshot(['baseline']));
  await closeMarkdownDocumentSession(editor, 'doc-a');
  expect(history.hasVersions('doc-a', 'b0')).toBe(false);
  expect(history.hasVersions('doc-b', 'b0')).toBe(true);
  history.clearDocumentBlockHistory('doc-b');
});

it('行内部分接受在提交前不改变可见文档，并携带剩余提议', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['old'], pending('new')));
  const original = editor.state.doc;
  let target: { from: number; to: number } | undefined;
  original.descendants((node, pos) => {
    if (node.marks.some(mark => mark.type.name === 'revisionMark' && mark.attrs.changeType === 'insert')) {
      target = { from: pos, to: pos + node.nodeSize };
    }
  });
  if (!target) throw new Error('Expected inserted revision text');
  mocks.commit.mockResolvedValueOnce({ success: false, error: 'conflict' });
  await expect(useRevisionStore(editor).acceptSingleRevision('b0', target.from, target.to)).rejects.toThrow('conflict');
  expect(mocks.report).toHaveBeenCalledWith(expect.any(Error), 'commit');
  expect(editor.state.doc.eq(original)).toBe(true);
  const request: MarkdownRevisionCommit = mocks.commit.mock.calls[0]?.[0];
  expect(request.decision).toEqual({ mode: 'resolve', blockId: 'b0', remainingMarkdown: 'new' });
  expect(JSON.stringify(request.baseline)).toContain('new');
});

it('接受成功后安装完整快照，同时保留另一块本地草稿的提交结果', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['old', 'second']));
  editBlock(editor, 1, 'local draft');
  mocks.commit.mockResolvedValueOnce({ success: true, data: snapshot(['accepted', 'local draft'], [], 2) });
  await useRevisionStore(editor).acceptAllRevisionsInDocument();
  expect(editor.state.doc.textContent).toBe('acceptedlocal draft');
  expect(useRevisionStore(editor).canonicalPendingBlockCount.value).toBe(0);
  expect(mocks.dirty).toHaveBeenLastCalledWith(false);
});

it('表格替换投影的历史块不进入保存正文，Pending 清空后恢复完整原结构', async () => {
  const editor = createEditor();
  const original = snapshot(['original paragraph', 'second'], pending('| Header |\n| --- |\n| Value |'));
  await open(editor, original);
  const revision = useRevisionStore(editor);
  expect(revision.getCanonicalSession('b0')?.projection).toBe('ready');
  expect(editor.state.doc.childCount).toBe(3);
  expect(editor.state.doc.child(1).child(0).type.name).toBe('table');
  expect(revision.readBaseline().toJSON()).toEqual(editor.schema.nodeFromJSON(original.content).toJSON());
  editBlock(editor, 2, 'local draft');
  mocks.read.mockResolvedValueOnce({ success: true, data: original });
  mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => ({ success: true,
    data: { content: request.baseline, pendingRevisions: original.pendingRevisions, versionNumber: 2 } }));
  await saveMarkdownDocumentSession(editor, 'doc-a');
  expect(JSON.stringify(mocks.commit.mock.calls[0]?.[0].baseline)).not.toContain('table');
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(['original paragraph', 'local draft'], [], 2) });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(editor.state.doc.childCount).toBe(2);
  expect(editor.state.doc.textContent).toBe('original paragraphlocal draft');
  expect(revision.canonicalPendingBlockCount.value).toBe(0);
});

it('初次读取失败后解除会话，不能把上一份可见正文保存到加载失败的文件', async () => {
  const editor = createEditor();
  await open(editor, snapshot(['original'], []));
  const session = beginMarkdownDocumentSession(editor, 'failed-doc', { setDirty: mocks.dirty, reportError: mocks.report });
  mocks.read.mockResolvedValueOnce({ success: false, error: 'read failed' });
  await expect(loadMarkdownDocumentSession(editor, session)).rejects.toThrow('read failed');
  await expect(saveMarkdownDocumentSession(editor, 'failed-doc')).rejects.toThrow('会话不匹配');
  expect(mocks.commit).not.toHaveBeenCalled();
  expect(editor.state.doc.textContent).toBe('original');
});

it('大文档收到新快照时沿用已有的虚拟化窗口，不会全文装入', async () => {
  const editor = createEditor();
  editor.registerPlugin(createRenderVirtualizationPlugin());
  const initial = snapshot(Array.from({ length: 1600 }, (_, index) => `block ${index}`), []);
  const session = beginMarkdownDocumentSession(editor, 'large-doc', {
    setDirty: mocks.dirty, reportError: mocks.report,
    loadBaseline: document => { loadParsedDocumentAtomically(editor, document, {
      prepareState: state => prepareInitialRenderVirtualizationState(state, { enabled: true, initialHydratedBlockCount: 8 }),
    }); },
  });
  mocks.read.mockResolvedValueOnce({ success: true, data: initial });
  await loadMarkdownDocumentSession(editor, session);
  mocks.read.mockResolvedValueOnce({ success: true, data: { ...initial, pendingRevisions: pending('changed') } });
  await refreshMarkdownDocumentSession(editor, 'large-doc');
  const virtual = getRenderVirtualizationState(editor.state);
  expect(virtual?.enabled).toBe(true);
  expect(virtual?.hydratedSet.size).toBe(8);
});

function styledSnapshot(markdown: string): MarkdownRevisionSnapshot {
  const data = snapshot(['重点和原句。'], pending(markdown));
  const content = doc(['重点和原句。']);
  const paragraph = content.content?.[0]?.content?.[0];
  if (!paragraph) throw new Error('Missing fixture paragraph');
  paragraph.content = [
    { type: 'text', text: '重点', marks: [
      { type: 'textColor', attrs: { color: 'red_text' } },
      { type: 'textHighlight', attrs: { color: 'bright_yellow' } },
    ] },
    { type: 'text', text: '和原句。' },
  ];
  return { ...data, content };
}

it('真实 Pending 投影和刷新保留颜色高亮，格式修订不把颜色当作 AI 的删改意图', async () => {
  const editor = createEditor();
  const original = styledSnapshot('**重点**和改句。');
  await open(editor, original);
  const assertPresentation = () => {
    const preview = stripRevisionProjection(editor.state.doc.child(0), 'preview');
    const first = preview?.child(0).child(0);
    expect(first?.text).toBe('重点');
    expect(first?.marks.map(mark => mark.type.name)).toEqual(expect.arrayContaining(['bold', 'textColor', 'textHighlight']));
    expect(first?.marks.find(mark => mark.type.name === 'textColor')?.attrs.color).toBe('red_text');
    expect(first?.marks.find(mark => mark.type.name === 'textHighlight')?.attrs.color).toBe('bright_yellow');
    expect(useRevisionStore(editor).readBaseline().toJSON()).toEqual(editor.schema.nodeFromJSON(original.content).toJSON());
  };
  assertPresentation();
  mocks.read.mockResolvedValueOnce({ success: true, data: original });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  assertPresentation();
});

it.each(['accept', 'reject'] as const)('行内部分 %s 提交与重新投影保留未改文字的颜色高亮', async action => {
  const editor = createEditor();
  await open(editor, styledSnapshot('重点和原句。第一处新增。第二处新增。'));
  let target: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, position) => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'revisionMark' && mark.attrs.changeType === 'insert')) {
      target = { from: position, to: position + '第一处新增。'.length };
    }
  });
  if (!target) throw new Error('Missing projected insertion');
  mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => ({ success: true, data: {
    content: request.baseline, versionNumber: 2,
    pendingRevisions: request.decision?.mode === 'resolve' && request.decision.remainingMarkdown !== null
      ? pending(request.decision.remainingMarkdown, 1, 2) : [],
  } }));
  const revision = useRevisionStore(editor);
  await (action === 'accept' ? revision.acceptSingleRevision('b0', target.from, target.to)
    : revision.rejectSingleRevision('b0', target.from, target.to));
  const baseline = revision.readBaseline();
  expect(baseline.child(0).child(0).child(0).marks.map(mark => mark.type.name)).toEqual(expect.arrayContaining(['textColor', 'textHighlight']));
  expect(baseline.textContent).toBe(action === 'accept' ? '重点和原句。第一处新增。' : '重点和原句。');
  expect(stripRevisionProjection(editor.state.doc.child(0), 'preview')?.child(0).child(0).marks.map(mark => mark.type.name))
    .toEqual(expect.arrayContaining(['textColor', 'textHighlight']));
});

it('表格插行与改值后的 Pending 预览保留原单元格标注，历史投影不影响保存基线', async () => {
  const { importMarkdownToDocJson } = await import('src/domains/markdown/features/normalization');
  const imported = await importMarkdownToDocJson('| 名称 | 数值 |\n| --- | --- |\n| 重点 | 10 |\n| 次要 | 20 |');
  const editor = createEditor();
  const parsed = editor.schema.nodeFromJSON(imported.docJson);
  const oldRoot = parsed.child(0);
  const root = oldRoot.type.create({ ...oldRoot.attrs, id: 'b0' }, oldRoot.content);
  const initial = editor.schema.nodes.doc.create(null, root);
  const tr = editor.state.tr.replaceWith(0, editor.state.doc.content.size, initial.content);
  tr.doc.descendants((node, position) => {
    if (node.text === '重点') {
      tr.addMark(position, position + node.nodeSize, editor.schema.marks.textColor.create({ color: 'red_text' }));
      tr.addMark(position, position + node.nodeSize, editor.schema.marks.textHighlight.create({ color: 'bright_yellow' }));
    }
  });
  const baseline = tr.doc;
  await open(editor, { content: baseline.toJSON(), versionNumber: 1,
    pendingRevisions: pending('| 名称 | 数值 |\n| --- | --- |\n| 新增 | 5 |\n| 重点 | 12 |\n| 次要 | 20 |') });
  const revision = useRevisionStore(editor);
  let styled = '';
  editor.state.doc.forEach(node => {
    if (node.attrs.id !== 'b0') return;
    node.descendants(child => { if (child.marks.some(mark => mark.type.name === 'textColor')) styled += child.text ?? ''; });
  });
  expect(styled).toBe('重点');
  expect(revision.readBaseline().eq(baseline)).toBe(true);
});

it('跨 Revision 节点的 emoji 仍按完整字素判定，不保留改写后的半个高亮', async () => {
  const editor = createEditor();
  const content = doc(['👩‍💻']);
  const text = content.content?.[0]?.content?.[0]?.content?.[0];
  if (!text) throw new Error('Missing fixture text');
  text.marks = [{ type: 'textHighlight', attrs: { color: 'bright_yellow' } }];
  await open(editor, { content, versionNumber: 1, pendingRevisions: pending('👩‍🔬') });
  const preview = stripRevisionProjection(editor.state.doc.child(0), 'preview');
  expect(preview?.textContent).toBe('👩‍🔬');
  preview?.descendants(node => expect(node.marks.some(mark => mark.type.name === 'textHighlight')).toBe(false));
});

it('刷新失败后重读相同版本也能确认恢复，不误报为草稿已提交', async () => {
  const editor = createEditor();
  const baseline = snapshot(['original'], []);
  await open(editor, baseline);
  editBlock(editor, 0, 'local');
  mocks.read.mockResolvedValueOnce({ success: false, error: 'read failed' });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.report).toHaveBeenCalledWith(expect.any(Error), 'refresh');
  expect(mocks.recovered).not.toHaveBeenCalled();
  mocks.read.mockResolvedValueOnce({ success: true, data: baseline });
  await refreshMarkdownDocumentSession(editor, 'doc-a');
  expect(mocks.recovered).toHaveBeenCalledExactlyOnceWith('refresh');
  expect(editor.state.doc.textContent).toBe('local');
});

describe('正在正文里编辑时，文档在别处被更新', () => {
  const caretIn = (editor: Editor, blockIndex: number, offset: number) => {
    let from = 2;
    for (let index = 0; index < blockIndex; index++) from += editor.state.doc.child(index).nodeSize;
    return from + offset;
  };
  const readCaret = (editor: Editor) => {
    const { $head } = editor.state.selection;
    return [$head.node(1).attrs.id, $head.parentOffset];
  };
  const refresh = async (editor: Editor, data: MarkdownRevisionSnapshot) => {
    mocks.read.mockResolvedValueOnce({ success: true, data });
    await refreshMarkdownDocumentSession(editor, 'doc-a');
  };

  it('光标和焦点留在原处，接着打的字仍在原来的段落', async () => {
    const editor = createEditor();
    document.body.append(editor.view.dom);
    await open(editor, snapshot(['第一段', '第二段', '第三段'], []));
    editor.commands.setTextSelection(caretIn(editor, 2, 2));
    editor.view.focus();
    await refresh(editor, snapshot(['第一段被别处改长了', '第二段', '第三段'], [], 2));
    expect(readCaret(editor)).toEqual(['b2', 2]);
    expect(editor.view.hasFocus()).toBe(true);
    editor.view.dispatch(editor.state.tr.insertText('手写'));
    expect(editor.state.doc.child(2).textContent).toBe('第三手写段');
  });

  it('焦点不在正文时不抢焦点；所在段落被删时光标落到前一段末尾', async () => {
    const editor = createEditor();
    document.body.append(editor.view.dom);
    await open(editor, snapshot(['第一段', '第二段', '第三段'], []));
    editor.commands.setTextSelection(caretIn(editor, 2, 2));
    await refresh(editor, snapshot(['第一段', '第二段'], [], 2));
    expect(readCaret(editor)).toEqual(['b1', 3]);
    expect(editor.view.hasFocus()).toBe(false);
  });

  it('所在段落正显示修改建议、别的段落又来了新建议时，光标仍在原来的字后面', async () => {
    const editor = createEditor();
    await open(editor, snapshot(['旧文字结尾', '第二段'], pending('新文字结尾')));
    const size = editor.state.doc.child(0).textContent.length;
    expect(size).toBeGreaterThan('旧文字结尾'.length);
    editor.commands.setTextSelection(caretIn(editor, 0, size - 1));
    await refresh(editor, snapshot(['旧文字结尾', '第二段'], pending('新文字结尾', 2), 1));
    expect(readCaret(editor)).toEqual(['b0', size - 1]);
  });

  it('打开另一篇文档时从文首开始，不带上一篇的光标', async () => {
    const editor = createEditor();
    document.body.append(editor.view.dom);
    await open(editor, snapshot(['第一段', '第二段'], []));
    editor.commands.setTextSelection(caretIn(editor, 1, 2));
    await open(editor, snapshot(['另一篇', '另一段'], []), 'doc-b');
    expect(readCaret(editor)).toEqual(['b0', 0]);
  });
});
