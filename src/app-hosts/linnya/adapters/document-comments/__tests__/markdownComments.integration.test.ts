import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureDocumentCommentQuote, type DocumentCommentAuthor, type DocumentCommentQuote } from '@app/schemas';
import type { WorkspaceMarkdownNode } from '@linnya/markdown-document-core/workspace-schema';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { manageProjectTrash } from 'src/app-hosts/linnya/application/project-trash/orchestration/manageProjectTrash';
import { MarkdownDocumentService, PendingRevisionApplyService } from 'src/domains/markdown';
import { createProjectLifecycle } from 'src/domains/projects';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { AGENT, CLI, createCommentTestHost, UNNAMED_CLI, USER, type CommentTestHost } from './commentTestHost';

let host: CommentTestHost;
let documentId: string;

const block = (id: string, content: WorkspaceMarkdownNode, annotations: readonly unknown[] = []): WorkspaceMarkdownNode =>
  ({ type: 'rootBlock', attrs: { id, annotations }, content: [content] });
const paragraph = (id: string, text: string, annotations?: readonly unknown[]) => block(id, {
  type: 'baseBlock', attrs: { id: `${id}-inner` }, content: text ? [{ type: 'text', text }] : [],
}, annotations);
const doc = (...content: WorkspaceMarkdownNode[]) => ({ type: 'doc', content });

const store = () => createMarkdownDocumentStore(host.db());
const save = (...content: WorkspaceMarkdownNode[]) => store().updateDocument(documentId, doc(...content));
const version = () => store().getLatestVersion(documentId)?.version_number;
const comment = (commentId: string, part: string, quote: DocumentCommentQuote | null = null, author: DocumentCommentAuthor = USER) =>
  host.apply(documentId, { type: 'create', commentId, part, quote, body: `评论 ${commentId}` }, author);
const reply = (threadId: string, commentId: string, author: DocumentCommentAuthor = USER) =>
  host.apply(documentId, { type: 'reply', threadId, commentId, body: `回复 ${commentId}` }, author);

function quoteOf(texts: string | readonly string[], words: string): DocumentCommentQuote {
  const lines = typeof texts === 'string' ? [texts] : texts;
  const start = lines[0].indexOf(words);
  return captureDocumentCommentQuote(index => lines[index] ?? null, { start, end: { block: 0, offset: start + words.length } });
}

beforeEach(() => {
  host = createCommentTestHost();
  documentId = host.workspace().createDocument(host.projectId, '方案', null, 'document');
  store().createDocument(documentId, doc(
    paragraph('p1', '先做访谈，再写方案。'),
    paragraph('p2', '预算待定，周期三个月。'),
    block('code', { type: 'codeBlock', attrs: { id: 'code-inner' }, content: [{ type: 'text', text: 'run()' }] }),
  ));
  host.events.length = 0;
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  host.dispose();
});

describe('Markdown 文档的评论', () => {
  it('列表按正文实际内容核对无批注结论，不能因版本号未变或转存表为空而漏报', async () => {
    await comment('on-p1', 'p1');
    const annotated = store().getLatestVersion(documentId);
    if (!annotated) throw new Error('缺少带批注的版本');
    save(paragraph('p1', '先做访谈。'));
    const clean = store().getLatestVersion(documentId);
    if (!clean) throw new Error('缺少无批注的版本');
    await store().openEditorSnapshot(documentId);
    expect(await host.list(documentId)).toEqual([]);
    const replace = host.db().prepare('UPDATE document_versions SET content_json = ? WHERE id = ?');
    replace.run(annotated.content_json, clean.id);
    expect(await host.list(documentId)).toMatchObject([{ id: 'on-p1', anchor: 'current' }]);
    replace.run(clean.content_json, clean.id);
    expect(await host.list(documentId)).toEqual([]);
  });

  it('整段、几个字和没有文字的块都能评论，同一处可以多条，按内容先后列出；存进正文并跟着正文通知', async () => {
    await comment('on-code', 'code');
    await comment('words', 'p1', quoteOf('先做访谈，再写方案。', '再写方案'));
    await comment('whole', 'p1');
    await comment('second', 'p2', null, AGENT);
    await reply('whole', 'r1', AGENT);
    await reply('whole', 'r2', UNNAMED_CLI);

    const threads = await host.list(documentId);
    expect(threads.map(thread => thread.id)).toEqual(['whole', 'words', 'second', 'on-code']);
    expect(threads.every(thread => thread.anchor === 'current')).toBe(true);
    expect(threads[0]).toMatchObject({
      author: USER,
      target: { part: 'p1', quote: null, excerpt: '先做访谈，再写方案。' },
      replies: [{ id: 'r1', author: AGENT }, { id: 'r2', author: UNNAMED_CLI }],
    });
    expect(threads[1]?.target.excerpt).toBe('再写方案');
    expect(threads[2]?.author).toEqual(AGENT);
    expect(threads[3]?.target).toMatchObject({ excerpt: null, label: { key: 'workspace.markdownBlock.code' } });

    // 每次操作恰好一个正文版本、一条正文更新；没有另发评论事件，也没有写共用评论表。
    expect(version()).toBe(7);
    expect(host.events.map(event => event.type)).toEqual(Array.from({ length: 6 }, () => 'workspace.document.updated'));
    expect(host.events[5]).toMatchObject({ documentId, versionNumber: 7, mutationKind: 'incremental' });
    expect(host.db().prepare('SELECT count(*) FROM document_comments').pluck().get()).toBe(0);
  });

  it('要评论的段落或文字已经不在时不写入，也不产生版本', async () => {
    const create = { type: 'create', commentId: 'c', body: '内容' } as const;
    expect(await host.failure(documentId, { ...create, part: 'missing', quote: null })).toBe('part_not_found');
    expect(await host.failure(documentId, { ...create, part: 'p2', quote: quoteOf('先做访谈，再写方案。', '再写方案') })).toBe('quote_not_found');
    expect(version()).toBe(1);
    expect(host.events).toEqual([]);
  });

  it('修改、标记、重新打开、删除；重启后都还在', async () => {
    await comment('a', 'p1', quoteOf('先做访谈，再写方案。', '访谈'));
    await comment('b', 'p2');
    await reply('a', 'a-kept', AGENT);
    await reply('a', 'a-dropped');
    await host.apply(documentId, { type: 'edit', commentId: 'a', body: '改过' });
    await host.apply(documentId, { type: 'edit', commentId: 'a-dropped', body: '回复改过' });
    expect(await host.list(documentId)).toMatchObject([
      { id: 'a', body: '改过', replies: [{ id: 'a-kept', author: AGENT }, { id: 'a-dropped', body: '回复改过' }] },
      { id: 'b' },
    ]);

    const resolved = await host.apply(documentId, { type: 'set_resolved', threadIds: ['a', 'b'], resolved: true });
    expect(resolved.every(thread => thread.resolvedAt !== null)).toBe(true);
    const marked = version();
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['a', 'b'], resolved: true });
    expect(version()).toBe(marked);
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['b'], resolved: false });
    host.reopen();
    expect((await host.list(documentId)).map(thread => thread.resolvedAt !== null)).toEqual([true, false]);

    // 删掉的已经不在正文里，后端撤不回来；撤回由编辑器完成。
    const kept = await host.apply(documentId, { type: 'delete', commentId: 'a-dropped' });
    expect(kept).toMatchObject([{ id: 'a', replies: [{ id: 'a-kept' }] }]);
    await host.apply(documentId, { type: 'delete', commentId: 'a' });
    expect((await host.list(documentId)).map(thread => thread.id)).toEqual(['b']);
    for (const commentId of ['a', 'a-dropped', 'never']) {
      expect(await host.failure(documentId, { type: 'restore', commentId })).toBe('comment_not_found');
    }
  });

  it('Agent 和外部调用方的限制与其他文档类型一样，被拒绝时正文不变', async () => {
    await comment('user', 'p1');
    await comment('agent', 'p1', null, AGENT);
    await reply('agent', 'user-reply');
    await comment('cli', 'p2', null, CLI);
    const before = version();
    for (const author of [AGENT, CLI]) {
      expect(await host.failure(documentId, { type: 'set_resolved', threadIds: ['user'], resolved: true }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'delete', commentId: 'user' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'edit', commentId: 'user-reply', body: 'x' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'delete', commentId: 'agent' }, author)).toBe('not_allowed');
    }
    expect(version()).toBe(before);
    await host.apply(documentId, { type: 'delete', commentId: 'cli' }, CLI);
    expect(version()).toBe((before ?? 0) + 1);
  });

  it('已有的批注照样读得出是谁写的，没有来源的旧回复按名字认', async () => {
    const at = '2026-09-04T00:00:00.000Z';
    const annotation = (id: string, author: string, meta: object, replies: readonly object[] = []) => ({
      id, content: id, author, state: 'confirmed', createdAt: at, updatedAt: at, resolvedAt: null, replies, meta,
    });
    save(paragraph('p1', '正文', [
      annotation('manual', 'User', { source: 'manual' }, [
        { id: 'old-user', content: '旧回复', author: 'User', createdAt: at },
        { id: 'old-agent', content: '旧回复', author: 'AI', createdAt: at },
      ]),
      annotation('review', '审阅员', { source: 'review', agentId: 'reviewer' }),
      annotation('default', 'Linnya', { source: 'agent', agentId: 'default', runId: 'run' }),
    ]));
    expect((await host.list(documentId)).map(thread => [thread.id, thread.author, thread.replies.map(value => value.author.kind)])).toEqual([
      ['manual', USER, ['user', 'agent']],
      ['review', { kind: 'agent', agentId: 'reviewer', name: '审阅员', conversationId: null }, []],
      ['default', { kind: 'agent', agentId: null, name: 'Linnya', conversationId: null }, []],
    ]);
  });

  it('原文改动后说明已改动，改回来又对得上；整段批注不因文字改动而失效', async () => {
    await comment('words', 'p1', quoteOf('先做访谈，再写方案。', '再写方案'));
    await comment('whole', 'p1');
    const annotations = store().getDocument(documentId).content[0]?.attrs?.annotations;
    if (!Array.isArray(annotations)) throw new Error('批注没有写进正文');
    const anchors = async () => Object.fromEntries((await host.list(documentId)).map(thread => [thread.id, thread.anchor]));
    save(paragraph('p1', '先做访谈，再写初稿。', annotations));
    expect(await anchors()).toEqual({ whole: 'current', words: 'changed' });
    expect((await host.list(documentId)).find(thread => thread.id === 'words')?.target.excerpt).toBe('再写方案');
    save(paragraph('p0', '新的开头'), paragraph('p1', '首先，先做访谈，再写方案。', annotations));
    expect(await anchors()).toEqual({ whole: 'current', words: 'current' });
  });

  it('待确认的修改、新增、删除都能评论、回复、标记，修订原样留着，接受后评论还在', async () => {
    const markdown = store();
    save(...markdown.getDocument(documentId).content, paragraph('inserted', ''));
    markdown.setPendingRevision(documentId, 'p1', '先做问卷，再写方案。', 'tool', { operation: 'update' });
    markdown.setPendingRevision(documentId, 'p2', '', 'tool', { operation: 'delete' });
    markdown.setPendingRevision(documentId, 'inserted', '新增一段结论。', 'tool', { operation: 'insert' });
    const pendings = markdown.getPendingRevisions(documentId);

    await comment('old-words', 'p1', quoteOf('先做访谈，再写方案。', '访谈'));
    await comment('new-words', 'p1', quoteOf('先做问卷，再写方案。', '问卷'));
    await comment('deleting', 'p2', quoteOf('预算待定，周期三个月。', '周期三个月'));
    await comment('inserting', 'inserted', quoteOf('新增一段结论。', '结论'));
    await comment('inserting-whole', 'inserted');
    await reply('deleting', 'r');
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['inserting'], resolved: true });

    const threads = await host.list(documentId);
    expect(threads.map(thread => [thread.id, thread.anchor])).toEqual([
      ['old-words', 'current'], ['new-words', 'current'], ['deleting', 'current'],
      ['inserting-whole', 'current'], ['inserting', 'current'],
    ]);
    expect(threads.find(thread => thread.id === 'inserting-whole')?.target.excerpt).toBe('新增一段结论。');
    expect(store().getPendingRevisions(documentId)).toEqual(pendings);

    const service = new MarkdownDocumentService(host.db());
    const current = service.getEditorSnapshot(documentId);
    await new PendingRevisionApplyService(service).commitEditorRevision({
      documentId,
      expectedVersionNumber: current.versionNumber,
      expectedPending: current.pendings.map(({ id, revision }) => ({ id, revision })),
      baseline: current.content,
      decision: { mode: 'accept' },
    });
    expect((await host.list(documentId)).map(thread => [thread.id, thread.anchor])).toEqual([
      ['old-words', 'changed'], ['new-words', 'current'], ['inserting-whole', 'current'], ['inserting', 'current'],
      ['deleting', 'deleted'],
    ]);
  });

  it('进回收站后读不到，恢复后仍在；换项目跟着走；复制出来的文档没有评论', async () => {
    await comment('a', 'p1');
    const db = host.db();
    const resolveLifecycle = createWorkspaceDocumentLifecycleProviderResolver({
      db, databaseService: host.databaseService(), workspaceService: host.workspace(),
    });
    const copy = await resolveLifecycle('document')?.duplicate?.({
      sourceDocumentId: documentId, projectId: host.projectId, parentId: null, name: '副本',
    });
    if (!copy) throw new Error('复制失败');
    expect(await host.list(copy.documentId)).toEqual([]);
    expect(store().getDocument(copy.documentId).content).toHaveLength(3);
    expect(await host.list(documentId)).toHaveLength(1);

    host.workspace().deleteNode(documentId);
    expect(await host.operations().list(documentId)).toEqual({ success: false, code: 'document_not_found' });
    await manageProjectTrash(db, { action: 'restore', projectId: host.projectId, item: { kind: 'document', id: documentId } });
    const target = createProjectLifecycle(db).create({ name: '另一个项目' });
    transferWorkspaceNode({ db, nodeId: documentId, targetProjectId: target, mutationPublisher: { publish: () => {} } });
    expect(await host.list(documentId)).toMatchObject([{ id: 'a' }]);
  });
});
