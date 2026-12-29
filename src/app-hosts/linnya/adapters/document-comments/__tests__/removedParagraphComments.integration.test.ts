import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MarkdownRootEditSchema, type MarkdownRevisionCommit } from '@app/schemas';
import type { WorkspaceMarkdownNode } from '@linnya/markdown-document-core/workspace-schema';
import { createWorkspaceDocumentHistoryOperations } from 'src/app-hosts/linnya/adapters/document-history/createWorkspaceDocumentHistoryOperations';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { PendingRevisionApplyService, type MarkdownDocJson } from 'src/domains/markdown';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';
import { WriteFileTool } from 'src/tools/workspace/write_file/WriteFileTool';
import type { ToolContext } from 'src/tools/types';
import { AGENT, createCommentTestHost, USER, type CommentTestHost } from './commentTestHost';

let host: CommentTestHost;
let documentId: string;

const locator = 'workspace:/方案.md';
const paragraph = (id: string, text: string): WorkspaceMarkdownNode => ({
  type: 'rootBlock', attrs: { id }, content: [{ type: 'baseBlock', attrs: { id: `${id}-inner` }, content: [{ type: 'text', text }] }],
});
const store = () => createMarkdownDocumentStore(host.db());
const body = () => store().getDocument(documentId);
const blockIds = () => body().content.map(root => root.attrs?.id);
const states = async () => (await host.list(documentId)).map(thread => [thread.id, thread.anchor]);
const storedInTable = () => host.db().prepare('SELECT id FROM document_comments ORDER BY id').pluck().all();
const comment = (commentId: string, part: string) =>
  host.apply(documentId, { type: 'create', commentId, part, quote: null, body: `评论 ${commentId}` });
const without = (document: MarkdownDocJson, id: string): MarkdownDocJson =>
  ({ ...document, content: document.content.filter(root => root.attrs?.id !== id) });

/** 编辑器的保存与接受、拒绝，返回交还给编辑器的那份正文。 */
async function commit(baseline: MarkdownDocJson, decision?: MarkdownRevisionCommit['decision']): Promise<MarkdownDocJson> {
  const { versionNumber, pendings } = store().getEditorSnapshot(documentId);
  const saved = await new PendingRevisionApplyService(store()).commitEditorRevision({
    documentId, baseline, expectedVersionNumber: versionNumber,
    expectedPending: pendings.map(({ id, revision }) => ({ id, revision })),
    ...(decision ? { decision } : {}),
  });
  return saved.content;
}

function agentContext(): ToolContext {
  return {
    databaseService: host.databaseService(), workspaceService: host.workspace(),
    workspaceProjectId: host.projectId, conversationId: 'conversation',
  };
}
const agentEdit = (old_string: string, new_string: string) =>
  new EditFileTool().run({ locator, old_string, new_string }, agentContext());
const agentWrite = (content: string) => new WriteFileTool().run({ locator, content }, agentContext());

/** 记下现在这一版，再把已有版本都推到一小时前：短时间内的中间版本会被历史精简掉。 */
function keepVersion(): number {
  const version = store().getLatestVersion(documentId);
  if (!version) throw new Error('版本不存在');
  host.db().prepare('UPDATE document_versions SET created_at = created_at - 3600000').run();
  return version.version_number;
}

async function restoreVersion(order: number): Promise<void> {
  const history = createWorkspaceDocumentHistoryOperations(host.databaseService());
  const version = store().getVersion(documentId, order);
  const current = store().getLatestVersion(documentId);
  if (!version || !current) throw new Error('版本不存在');
  const result = await history.restore({ documentId, versionId: version.id, expectedCurrentVersionId: current.id });
  if (!result.success) throw new Error(JSON.stringify(result));
}

beforeEach(() => {
  host = createCommentTestHost();
  installWorkspaceMutationPublisher(event => { host.events.push(event); });
  documentId = host.workspace().createDocument(host.projectId, '方案.md', null, 'document');
  store().createDocument(documentId, { type: 'doc', content: [
    paragraph('p1', '先做访谈。'), paragraph('p2', '预算待定。'), paragraph('p3', '结论。'),
  ] });
});

afterEach(async () => {
  clearWorkspaceMutationPublisherForTesting();
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  host.dispose();
});

describe('段落没了，上面的评论还在', () => {
  it('编辑器只补读转存的讨论，完整列表仍包含当前批注，段落恢复后不再转存', async () => {
    await comment('a', 'p1');
    await comment('b', 'p2');
    const original = body();
    const detached = () => host.invokeAsRenderer('document-comments:list', { documentId, anchor: 'deleted' });
    await commit(without(original, 'p1'));
    const full = await host.list(documentId);
    expect(full.map(thread => thread.id)).toEqual(['b', 'a']);
    expect(await detached()).toEqual({ success: true, threads: [full[1]] });
    await commit(original);
    expect(await detached()).toEqual({ success: true, threads: [] });
    expect(await states()).toEqual([['a', 'current'], ['b', 'current']]);
  });

  it('原位编辑删掉的批注不转存，之前删段转存的评论仍能随段落恢复', async () => {
    await comment('on-p1', 'p1');
    await comment('on-p2', 'p2');
    await comment('on-p3', 'p3');
    const first = body().content[0];
    await commit(without(body(), 'p1'));
    const { content, versionNumber } = store().getEditorSnapshot(documentId);
    const edit = MarkdownRootEditSchema.parse({
      documentId, expectedVersionNumber: versionNumber,
      edits: [{ rootIndex: 0, before: content.content[0], after: paragraph('p2', '预算已定。') }],
    });
    await expect(store().saveEditorRootEdit(edit, () => { throw new Error('回滚本次编辑'); }))
      .rejects.toThrow('回滚本次编辑');
    expect(await states()).toEqual([['on-p2', 'current'], ['on-p3', 'current'], ['on-p1', 'deleted']]);

    const saved = await store().saveEditorRootEdit(edit, () => {});
    expect(saved?.changed).toBe(true);
    expect(await states()).toEqual([['on-p3', 'current'], ['on-p1', 'deleted']]);
    expect(storedInTable()).toEqual(['on-p1']);
    await commit({ ...body(), content: [first, ...body().content] });
    expect(await states()).toEqual([['on-p1', 'current'], ['on-p3', 'current']]);
    expect(storedInTable()).toEqual([]);
  });

  it('用户删掉段落并保存：排在最后，写明当时评论的是什么，回复和已解决都在', async () => {
    await comment('on-p1', 'p1');
    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r1', body: '已改' }, AGENT);
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['on-p1'], resolved: true });
    await comment('on-p3', 'p3');
    const before = (await host.list(documentId)).find(thread => thread.id === 'on-p1');

    await commit(without(body(), 'p1'));

    const threads = await host.list(documentId);
    expect(threads.map(thread => [thread.id, thread.anchor])).toEqual([['on-p3', 'current'], ['on-p1', 'deleted']]);
    expect(threads[1]).toEqual({ ...before, anchor: 'deleted' });
    expect(threads[1]?.target.excerpt).toBe('先做访谈。');
    // 别处的评论还在正文里，没有跟着存进表。
    expect(storedInTable()).toEqual(['on-p1', 'r1']);
  });

  it('接受 Agent 的删除后，评论留在列表里', async () => {
    await comment('on-p2', 'p2');
    store().setPendingRevision(documentId, 'p2', '', 'tool', { operation: 'delete' });
    expect(await states()).toEqual([['on-p2', 'current']]);
    await commit(body(), { mode: 'accept' });
    expect(await states()).toEqual([['on-p2', 'deleted']]);
  });

  it.each([
    ['用户拒绝新增', () => commit(body(), { mode: 'reject' })],
    ['Agent 下一次写入去掉它', () => agentWrite('先做访谈。\n\n预算待定。\n\n结论。')],
  ])('待确认新增的段落消失（%s）：摘录是当时要写入的文字', async (_name, disappear) => {
    await agentEdit('结论。', '结论。\n\n新增一段风险。');
    const added = blockIds().find(id => !['p1', 'p2', 'p3'].includes(String(id)));
    await comment('on-added', String(added));
    await disappear();
    expect(blockIds()).toEqual(['p1', 'p2', 'p3']);
    expect(await host.list(documentId)).toMatchObject([
      { id: 'on-added', anchor: 'deleted', target: { excerpt: '新增一段风险。' } },
    ]);
  });

  it('Agent 整篇重写、漏写了批注，用户接受以后一条评论都不少', async () => {
    await comment('on-p1', 'p1');
    await comment('on-p3', 'p3');
    await agentWrite('全新的一份方案。');
    expect(await states()).toEqual([['on-p1', 'current'], ['on-p3', 'current']]);
    await commit(body(), { mode: 'accept' });
    expect(body().content).toHaveLength(1);
    expect((await states()).map(([id]) => id).sort()).toEqual(['on-p1', 'on-p3']);
    expect(storedInTable()).toEqual(['on-p3']);
  });

  it('用户先删评论再删段落，评论不会回到列表；批注搬到别的段落也不算没了', async () => {
    await comment('deleted', 'p1');
    await comment('moved', 'p2');
    await host.apply(documentId, { type: 'delete', commentId: 'deleted' });
    await commit(without(body(), 'p1'));
    expect(await states()).toEqual([['moved', 'current']]);

    const current = body();
    const annotations = current.content[0]?.attrs?.annotations;
    await commit({ ...current, content: [{ ...current.content[1], attrs: { ...current.content[1]?.attrs, annotations } }] });
    expect(await host.list(documentId)).toMatchObject([{ id: 'moved', anchor: 'current', target: { part: 'p3' } }]);
    expect(storedInTable()).toEqual([]);
  });
});

describe('段落没了以后，评论照样能处理', () => {
  it('回复、修改、标记、删除、撤回都能用，权限不变；只通知评论变了，不多存正文版本', async () => {
    await comment('on-p1', 'p1');
    await comment('on-p3', 'p3');
    await commit(without(body(), 'p1'));
    const version = store().getLatestVersion(documentId)?.version_number;
    host.events.length = 0;

    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r1', body: '还要做吗' }, AGENT);
    await host.apply(documentId, { type: 'edit', commentId: 'on-p1', body: '改过的评论' });
    expect(await host.failure(documentId, { type: 'edit', commentId: 'on-p1', body: '越权' }, AGENT)).toBe('not_allowed');
    expect(await host.failure(documentId, { type: 'delete', commentId: 'on-p1' }, AGENT)).toBe('not_allowed');
    expect(await host.failure(documentId, { type: 'set_resolved', threadIds: ['on-p1'], resolved: true }, AGENT)).toBe('not_allowed');
    expect(await host.failure(documentId, { type: 'reply', threadId: 'on-p3', commentId: 'r1', body: '编号重复' })).toBe('comment_exists');
    await host.apply(documentId, { type: 'delete', commentId: 'on-p1' });
    expect(await states()).toEqual([['on-p3', 'current']]);
    const restored = await host.apply(documentId, { type: 'restore', commentId: 'on-p1' });
    expect(restored).toMatchObject([{ id: 'on-p1', anchor: 'deleted', body: '改过的评论', replies: [{ id: 'r1' }] }]);

    expect(host.events.map(event => event.type)).toEqual(Array.from({ length: 4 }, () => 'workspace.comments.updated'));
    expect(store().getLatestVersion(documentId)?.version_number).toBe(version);

    // 一次标记两处的评论：正文变了，只发正文事件。
    host.events.length = 0;
    const marked = await host.apply(documentId, { type: 'set_resolved', threadIds: ['on-p1', 'on-p3'], resolved: true });
    expect(marked.map(thread => thread.resolvedAt !== null)).toEqual([true, true]);
    expect(host.events.map(event => event.type)).toEqual(['workspace.document.updated']);
  });

  it('给 Agent 和导出用的全文只带正文里的；文档彻底删除时一起清理', async () => {
    await comment('on-p1', 'p1');
    await commit(without(body(), 'p1'));
    expect(JSON.stringify(body())).not.toContain('on-p1');
    host.db().prepare('DELETE FROM workspace_nodes WHERE id = ?').run(documentId);
    expect(storedInTable()).toEqual([]);
  });
});

describe('段落回来，评论跟着回到正文', () => {
  it('撤销删除：以正文那条为准，补上期间的新回复和已解决，保存回执里就有', async () => {
    await comment('on-p1', 'p1');
    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r1', body: '原来的回复' });
    const before = body();
    await commit(without(before, 'p1'));
    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r2', body: '段落不在时写的' }, AGENT);
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['on-p1'], resolved: true });

    const receipt = await commit(before);
    expect(receipt).toEqual(body());
    const [thread] = await host.list(documentId);
    expect(thread).toMatchObject({ id: 'on-p1', anchor: 'current', author: USER, replies: [{ id: 'r1' }, { id: 'r2', author: AGENT }] });
    expect(thread?.resolvedAt).not.toBeNull();
    expect(storedInTable()).toEqual([]);

    // 编辑器装上回执以后接着保存、再删再撤销，都不丢也不重复。
    await commit(without(receipt, 'p1'));
    await commit(receipt);
    expect((await host.list(documentId))[0]?.replies.map(reply => reply.id)).toEqual(['r1', 'r2']);
  });

  it('剪走段落后把文字连评论粘进另一段，与别段的改动一起原位保存：期间的新回复补上，回执和落库是同一份', async () => {
    await comment('on-p1', 'p1');
    const [cut] = body().content;
    await commit(without(body(), 'p1'));
    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r1', body: '段落不在时写的' }, AGENT);

    const { content: before, versionNumber } = store().getEditorSnapshot(documentId);
    const [p2, p3] = before.content;
    if (!cut || !p2 || !p3) throw new Error('夹具段落不存在');
    const pasted = { ...p2, attrs: { ...p2.attrs, annotations: cut.attrs?.annotations } };
    const edited = paragraph('p3', '结论改过。');
    const saved = await new PendingRevisionApplyService(store()).commitRootEdit({
      documentId, expectedVersionNumber: versionNumber,
      edits: [{ rootIndex: 0, before: { ...p2 }, after: pasted }, { rootIndex: 1, before: { ...p3 }, after: { ...edited } }],
    }, () => {});

    if (saved.status !== 'saved') throw new Error(saved.status);
    expect(saved.roots).toEqual(body().content);
    expect(await host.list(documentId)).toMatchObject([{ id: 'on-p1', anchor: 'current', target: { part: 'p2' }, replies: [{ id: 'r1' }] }]);
    expect(storedInTable()).toEqual([]);
  });

  it('列表里删掉的评论跟着撤销回来后，再删段落照样能转存', async () => {
    await comment('on-p1', 'p1');
    const before = body();
    await commit(without(before, 'p1'));
    await host.apply(documentId, { type: 'delete', commentId: 'on-p1' });
    await commit(before);
    expect(await states()).toEqual([['on-p1', 'current']]);
    await commit(without(before, 'p1'));
    expect(await states()).toEqual([['on-p1', 'deleted']]);
  });

  it('恢复历史版本：只恢复正文，评论保留现在的；段落在就挂回去，不在就留在列表；接着再恢复一次也不丢', async () => {
    await comment('old', 'p1');
    const withOldComment = keepVersion();
    await host.apply(documentId, { type: 'delete', commentId: 'old' });
    await comment('later', 'p1');
    await comment('on-p2', 'p2');
    await commit(without(body(), 'p2'));
    const withoutP2 = keepVersion();
    await host.apply(documentId, { type: 'reply', threadId: 'on-p2', commentId: 'r1', body: '段落不在时写的' });

    await restoreVersion(withOldComment);
    expect(blockIds()).toEqual(['p1', 'p2', 'p3']);
    // 旧版里的 old 是用户删掉的，不带回来；后来写的 later 还在。
    expect(await states()).toEqual([['later', 'current'], ['on-p2', 'current']]);
    expect((await host.list(documentId))[1]?.replies.map(reply => reply.id)).toEqual(['r1']);

    await restoreVersion(withoutP2);
    expect(await states()).toEqual([['later', 'current'], ['on-p2', 'deleted']]);
    await restoreVersion(withOldComment);
    expect(await states()).toEqual([['later', 'current'], ['on-p2', 'current']]);
    expect(storedInTable()).toEqual([]);
  });
});
