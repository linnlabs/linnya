import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureDocumentCommentQuote, type DocumentCommentAuthor, type DocumentCommentQuote } from '@app/schemas';
import { manageProjectTrash } from 'src/app-hosts/linnya/application/project-trash/orchestration/manageProjectTrash';
import { createProjectLifecycle } from 'src/domains/projects';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { AGENT, CLI, createCommentTestHost, RESEARCHER, UNNAMED_CLI, USER, type CommentTestHost } from './commentTestHost';

const docType = 'card_fixture';
const DAY = 24 * 60 * 60 * 1000;

interface Card {
  label: string;
  text: string | null;
  order: number;
}

let host: CommentTestHost;
let documentId: string;
let enabled: boolean;
let cards: Map<string, Card>;
let describeCalls: string[][];

beforeEach(() => {
  enabled = true;
  describeCalls = [];
  cards = new Map([
    ['card-1', { label: '第一张', text: '先做访谈，再写方案。先做访谈的原因见附录。', order: 1 }],
    ['card-2', { label: '第二张', text: '预算待定', order: 2 }],
    ['arrow', { label: '连线', text: null, order: 3 }],
  ]);
  registerDocumentTypeBackendHook({
    docType,
    displayName: '卡片',
    isEnabled: () => enabled,
    comments: {
      describeParts: ({ parts }) => {
        describeCalls.push([...parts]);
        return parts.flatMap(part => {
          const card = cards.get(part);
          return card ? [{ part, ...card }] : [];
        });
      },
    },
  });
  host = createCommentTestHost();
  documentId = host.workspace().createDocument(host.projectId, '卡片', null, docType);
});

afterEach(async () => {
  vi.useRealTimers();
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  unregisterDocumentTypeBackendHook(docType);
  host.dispose();
});

const comment = (commentId: string, part = 'card-1', quote: DocumentCommentQuote | null = null, author: DocumentCommentAuthor = USER) =>
  host.apply(documentId, { type: 'create', commentId, part, quote, body: `评论 ${commentId}` }, author);

const reply = (threadId: string, commentId: string, author: DocumentCommentAuthor = USER) =>
  host.apply(documentId, { type: 'reply', threadId, commentId, body: `回复 ${commentId}` }, author);

function quoteOf(part: string, words: string, from = 0): DocumentCommentQuote {
  const text = cards.get(part)?.text ?? '';
  const start = text.indexOf(words, from);
  return captureDocumentCommentQuote(() => text, { start, end: { block: 0, offset: start + words.length } });
}

describe('共用评论表', () => {
  it('同一处可以有多条，几个字和整个部分都能评论，按内容先后列出，一次只问一遍文档类型', async () => {
    await comment('late', 'card-2');
    await comment('whole');
    await comment('second-mention', 'card-1', quoteOf('card-1', '先做访谈', 5));
    await comment('first-mention', 'card-1', quoteOf('card-1', '先做访谈'));
    await comment('line', 'arrow');
    await reply('whole', 'r1', AGENT);

    describeCalls = [];
    const threads = await host.list(documentId);

    expect(threads.map(thread => thread.id)).toEqual(['whole', 'first-mention', 'second-mention', 'late', 'line']);
    expect(threads.every(thread => thread.anchor === 'current' && thread.resolvedAt === null)).toBe(true);
    expect(threads[0]).toMatchObject({
      author: USER,
      target: { part: 'card-1', quote: null, label: '第一张', excerpt: cards.get('card-1')?.text },
      replies: [{ id: 'r1', author: AGENT, body: '回复 r1' }],
    });
    expect(threads[2]?.target.excerpt).toBe('先做访谈');
    expect(threads[4]?.target.excerpt).toBeNull();
    expect(describeCalls).toHaveLength(1);
  });

  it('要评论的部分或文字已经不在时不写入', async () => {
    const quote = quoteOf('card-2', '预算待定');
    cards.set('card-2', { label: '第二张', text: '预算已定为十万', order: 2 });
    const create = { type: 'create', commentId: 'c', body: '内容' } as const;

    expect(await host.failure(documentId, { ...create, part: 'card-2', quote })).toBe('quote_not_found');
    expect(await host.failure(documentId, { ...create, part: 'missing', quote: null })).toBe('part_not_found');
    expect(await host.list(documentId)).toEqual([]);
  });

  it('修改、删除后撤回、标记和重新打开；重启后都还在', async () => {
    await comment('a');
    await comment('b');
    await reply('a', 'a-kept');
    await reply('a', 'a-dropped');
    await host.apply(documentId, { type: 'edit', commentId: 'a', body: '改过' });
    await host.apply(documentId, { type: 'delete', commentId: 'a-dropped' });
    expect(await host.apply(documentId, { type: 'delete', commentId: 'a' })).toEqual([]);
    expect((await host.list(documentId)).map(thread => thread.id)).toEqual(['b']);
    // 讨论不在时，里面的回复也改不到、撤不回。
    expect(await host.failure(documentId, { type: 'edit', commentId: 'a-kept', body: 'x' })).toBe('comment_not_found');
    expect(await host.failure(documentId, { type: 'restore', commentId: 'a-dropped' })).toBe('comment_not_found');

    host.reopen();
    // 撤回整条讨论，此前单独删掉的回复不跟着回来，它自己仍可以再撤回。
    expect(await host.apply(documentId, { type: 'restore', commentId: 'a' }))
      .toMatchObject([{ id: 'a', body: '改过', replies: [{ id: 'a-kept' }] }]);
    expect(await host.apply(documentId, { type: 'restore', commentId: 'a-dropped' }))
      .toMatchObject([{ replies: [{ id: 'a-kept' }, { id: 'a-dropped' }] }]);

    const resolved = await host.apply(documentId, { type: 'set_resolved', threadIds: ['a', 'b'], resolved: true });
    expect(resolved.every(thread => thread.resolvedAt !== null)).toBe(true);
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['b'], resolved: false });
    host.reopen();
    expect((await host.list(documentId)).map(thread => thread.resolvedAt !== null)).toEqual([true, false]);
  });

  it('批量标记里有一条已经不在，整批都不动；编号不能重复使用', async () => {
    await comment('a');
    await reply('a', 'r');
    expect(await host.failure(documentId, { type: 'set_resolved', threadIds: ['a', 'gone'], resolved: true })).toBe('comment_not_found');
    expect(await host.failure(documentId, { type: 'set_resolved', threadIds: ['r'], resolved: true })).toBe('comment_not_found');
    expect((await host.list(documentId))[0]?.resolvedAt).toBeNull();
    expect(await host.failure(documentId, { type: 'create', commentId: 'r', part: 'card-1', quote: null, body: 'x' })).toBe('comment_exists');
    await host.apply(documentId, { type: 'delete', commentId: 'r' });
    expect(await host.failure(documentId, { type: 'reply', threadId: 'a', commentId: 'r', body: 'x' })).toBe('comment_exists');
  });

  it('Agent 和外部调用方不能标记、撤回、删用户的，也不能删带别人回复的讨论，数据不变', async () => {
    await comment('user');
    await reply('user', 'agent-reply', AGENT);
    await comment('agent', 'card-1', null, AGENT);
    await reply('agent', 'user-reply');
    await comment('cli', 'card-1', null, CLI);
    await comment('unnamed', 'card-1', null, UNNAMED_CLI);
    const before = await host.list(documentId);
    host.events.length = 0;

    for (const author of [AGENT, CLI]) {
      expect(await host.failure(documentId, { type: 'set_resolved', threadIds: ['user'], resolved: true }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'delete', commentId: 'user' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'edit', commentId: 'user', body: 'x' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'restore', commentId: 'user' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'delete', commentId: 'agent' }, author)).toBe('not_allowed');
      expect(await host.failure(documentId, { type: 'delete', commentId: 'user-reply' }, author)).toBe('not_allowed');
    }
    // 另一个角色不是同一个作者；没报名字的外部调用方认不出是谁，自己写的也动不了。
    expect(await host.failure(documentId, { type: 'edit', commentId: 'agent-reply', body: 'x' }, RESEARCHER)).toBe('not_allowed');
    expect(await host.failure(documentId, { type: 'delete', commentId: 'unnamed' }, UNNAMED_CLI)).toBe('not_allowed');
    // 用户能删任何人的，但不能改别人写的。
    expect(await host.failure(documentId, { type: 'edit', commentId: 'agent', body: 'x' })).toBe('not_allowed');
    expect(await host.list(documentId)).toEqual(before);
    expect(host.events).toEqual([]);

    // 换一次对话仍是同一个 Agent；自己写的可以改和删。
    const later: DocumentCommentAuthor = { ...AGENT, conversationId: 'conv-2' };
    await host.apply(documentId, { type: 'edit', commentId: 'agent-reply', body: '补充' }, later);
    await host.apply(documentId, { type: 'delete', commentId: 'agent-reply' }, later);
    await host.apply(documentId, { type: 'delete', commentId: 'cli' }, CLI);
    await host.apply(documentId, { type: 'delete', commentId: 'user-reply' });
    await host.apply(documentId, { type: 'delete', commentId: 'agent' }, AGENT);
    expect((await host.list(documentId)).map(thread => thread.id)).toEqual(['user', 'unnamed']);
  });

  it('原文改动、只剩一部分、内容删除各自说明，恢复后自动接回', async () => {
    await comment('whole', 'card-2');
    await comment('words', 'card-1', quoteOf('card-1', '再写方案'));
    const original = new Map(cards);
    const anchors = async () => Object.fromEntries((await host.list(documentId)).map(thread => [thread.id, thread.anchor]));

    cards.set('card-1', { label: '第一张', text: '先做访谈，再写初稿。', order: 5 });
    cards.set('card-2', { label: '改名了', text: '预算十万', order: 2 });
    expect(await anchors()).toEqual({ whole: 'changed', words: 'changed' });
    expect((await host.list(documentId))[0]?.target).toMatchObject({ label: '改名了', excerpt: '预算待定' });

    cards.delete('card-2');
    const deleted = await host.list(documentId);
    expect(deleted.map(thread => [thread.id, thread.anchor])).toEqual([['words', 'changed'], ['whole', 'deleted']]);
    expect(deleted[1]?.target).toMatchObject({ label: '第二张', excerpt: '预算待定' });
    expect(await host.invokeAsRenderer('document-comments:list', { documentId, anchor: 'deleted' }))
      .toEqual({ success: true, threads: [deleted[1]] });
    // 内容没有了，讨论本身照样能回复和标记。
    expect(await reply('whole', 'after')).toMatchObject([{ anchor: 'deleted', replies: [{ id: 'after' }] }]);

    cards = original;
    expect(await anchors()).toEqual({ whole: 'current', words: 'current' });
  });

  it('过期的删除在下一次删除时清掉，七天内的仍可撤回', async () => {
    vi.useFakeTimers({ now: 100 * DAY, toFake: ['Date'] });
    await comment('old');
    await reply('old', 'old-reply');
    await comment('recent');
    await comment('trigger');
    await host.apply(documentId, { type: 'delete', commentId: 'old' });
    vi.setSystemTime(105 * DAY);
    await host.apply(documentId, { type: 'delete', commentId: 'recent' });
    vi.setSystemTime(108 * DAY);
    await host.apply(documentId, { type: 'delete', commentId: 'trigger' });

    expect(await host.failure(documentId, { type: 'restore', commentId: 'old' })).toBe('comment_not_found');
    expect(host.db().prepare("SELECT count(*) FROM document_comments WHERE id IN ('old', 'old-reply')").pluck().get()).toBe(0);
    expect(await host.apply(documentId, { type: 'restore', commentId: 'recent' })).toMatchObject([{ id: 'recent' }]);
  });

  it('只有真的改了才通知，通知不带内容；评论不改文档时间', async () => {
    const updatedAt = () => host.workspace().getNode(documentId)?.updated_at;
    const before = updatedAt();
    await comment('a');
    host.events.length = 0;
    await host.apply(documentId, { type: 'edit', commentId: 'a', body: '改过' });
    await host.apply(documentId, { type: 'edit', commentId: 'a', body: '改过' });
    await host.apply(documentId, { type: 'set_resolved', threadIds: ['a'], resolved: false });
    await host.apply(documentId, { type: 'restore', commentId: 'a' });
    expect(host.events).toEqual([{
      type: 'workspace.comments.updated', mutationId: expect.any(String), projectId: host.projectId, documentId, nodeType: docType,
    }]);
    expect(updatedAt()).toBe(before);
  });

  it('进回收站后读不到，恢复后仍在；换项目跟着走；彻底删除时一起清理', async () => {
    await comment('a');
    await reply('a', 'r');
    const db = host.db();
    host.workspace().deleteNode(documentId);
    expect(await host.operations().list(documentId)).toEqual({ success: false, code: 'document_not_found' });
    await manageProjectTrash(db, { action: 'restore', projectId: host.projectId, item: { kind: 'document', id: documentId } });
    expect(await host.list(documentId)).toHaveLength(1);

    const target = createProjectLifecycle(db).create({ name: '另一个项目' });
    transferWorkspaceNode({ db, nodeId: documentId, targetProjectId: target, mutationPublisher: { publish: () => {} } });
    expect(await host.list(documentId)).toMatchObject([{ id: 'a', replies: [{ id: 'r' }] }]);

    host.workspace().deleteNode(documentId);
    expect(await manageProjectTrash(db, { action: 'purge', projectId: target, item: { kind: 'document', id: documentId } }))
      .toMatchObject({ kind: 'purged' });
    expect(db.prepare('SELECT count(*) FROM document_comments').pluck().get()).toBe(0);
  });

  it('插件停用时说明不可用，重新启用后评论仍在；没声明的类型和文件夹不支持', async () => {
    await comment('a');
    enabled = false;
    expect(await host.operations().list(documentId)).toEqual({ success: false, code: 'comments_unavailable' });
    enabled = true;
    expect(await host.list(documentId)).toHaveLength(1);
    const folder = host.workspace().createFolder(host.projectId, '资料');
    expect(await host.operations().list(folder)).toEqual({ success: false, code: 'comments_unavailable' });
    expect(await host.operations().list('missing')).toEqual({ success: false, code: 'document_not_found' });
  });

  it('界面请求一律记成用户，不接受自报的身份', async () => {
    const command = { type: 'create', commentId: 'ui', part: 'card-1', quote: null, body: '界面写的' };
    await expect(host.invokeAsRenderer('document-comments:apply', { documentId, command, author: AGENT })).rejects.toThrow();
    expect(await host.invokeAsRenderer('document-comments:apply', { documentId, command })).toMatchObject({ success: true, threads: [{ author: USER }] });
    expect(await host.invokeAsRenderer('document-comments:list', { documentId })).toMatchObject({ success: true, threads: [{ id: 'ui' }] });
  });

  it('文档类型报错时写入撤销并返回通用失败', async () => {
    unregisterDocumentTypeBackendHook(docType);
    registerDocumentTypeBackendHook({
      docType, displayName: '卡片', comments: { describeParts: () => { throw new Error('读不出'); } },
    });
    expect(await host.failure(documentId, { type: 'create', commentId: 'x', part: 'card-1', quote: null, body: 'x' })).toBe('comment_failed');
    expect(host.db().prepare('SELECT count(*) FROM document_comments').pluck().get()).toBe(0);
  });

  it('已有数据库打开时补建评论表；按文档列出与按编号查找都走索引', () => {
    host.db().exec('DROP TABLE document_comments');
    host.reopen();
    const plan = (sql: string) => JSON.stringify(host.db().prepare(`EXPLAIN QUERY PLAN ${sql}`).all());
    expect(plan("SELECT * FROM document_comments WHERE document_id = 'd'")).toContain('USING INDEX');
    expect(plan("SELECT * FROM document_comments WHERE document_id = 'd' AND (id = 'c' OR thread_id = 'c')")).not.toContain('SCAN');
  });
});
