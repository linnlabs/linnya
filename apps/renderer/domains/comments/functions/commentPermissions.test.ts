import { describe, expect, it } from 'vitest';
import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import {
  canDeleteComment,
  canEditComment,
  canReplyToThread,
  canResolveThread,
  isSameCommentAuthor,
  listCommentMenuActions,
} from './commentPermissions';

const USER: DocumentCommentAuthor = { kind: 'user' };
const DEFAULT_AGENT: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: null,
  name: 'Linnya',
  conversationId: 'conv-1',
};
const REVIEW_AGENT: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'review',
  name: '审阅',
  conversationId: 'conv-2',
};
const REVIEW_AGENT_RENAMED: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'review',
  name: '审阅助手',
  conversationId: null,
};
const CLI_NAMED: DocumentCommentAuthor = {
  kind: 'external',
  name: 'CI Bot',
  conversationId: null,
};
const CLI_ANON: DocumentCommentAuthor = {
  kind: 'external',
  name: null,
  conversationId: null,
};

function makeThread(
  author: DocumentCommentAuthor,
  replies: DocumentCommentThread['replies'] = [],
  resolvedAt: number | null = null,
): DocumentCommentThread {
  return {
    id: 't1',
    author,
    body: '正文',
    createdAt: 1000,
    target: { part: 'p1', quote: null, label: '段落 1', excerpt: '原文' },
    anchor: 'current',
    resolvedAt,
    replies,
  };
}

describe('commentPermissions', () => {
  it('同一身份判定按种类、agentId、默认 Agent 名字与外部调用方名字区分', () => {
    expect(isSameCommentAuthor(USER, { kind: 'user' })).toBe(true);
    expect(isSameCommentAuthor(REVIEW_AGENT, REVIEW_AGENT_RENAMED)).toBe(true);
    expect(isSameCommentAuthor(DEFAULT_AGENT, { ...DEFAULT_AGENT, conversationId: null })).toBe(true);
    expect(isSameCommentAuthor(DEFAULT_AGENT, REVIEW_AGENT)).toBe(false);
    expect(isSameCommentAuthor(CLI_NAMED, { kind: 'external', name: 'CI Bot', conversationId: null })).toBe(true);
    // 没报名字的外部调用方认不出是谁，不能视为同一人。
    expect(isSameCommentAuthor(CLI_ANON, CLI_ANON)).toBe(false);
  });

  it('用户能改自己的、能删所有的，能标为已解决和重新打开', () => {
    const thread = makeThread(REVIEW_AGENT, [
      { id: 'r1', author: USER, body: '收到', createdAt: 2000 },
      { id: 'r2', author: DEFAULT_AGENT, body: '已改', createdAt: 3000 },
    ]);

    expect(canResolveThread(USER)).toBe(true);
    expect(canEditComment(thread, USER)).toBe(false);
    expect(canDeleteComment(thread, thread.id, USER)).toBe(true);
    expect(listCommentMenuActions(thread, thread, USER)).toEqual(['delete']);

    expect(listCommentMenuActions(thread, thread.replies[0]!, USER)).toEqual(['edit', 'delete']);
    expect(listCommentMenuActions(thread, thread.replies[1]!, USER)).toEqual(['delete']);
  });

  it('Agent 不能解决讨论；发起后若有他人回复则不能删整条讨论，但仍可改首条和删自己的回复', () => {
    const soloThread = makeThread(REVIEW_AGENT, [
      { id: 'r1', author: REVIEW_AGENT_RENAMED, body: '补充', createdAt: 2000 },
    ]);
    expect(canResolveThread(REVIEW_AGENT)).toBe(false);
    expect(listCommentMenuActions(soloThread, soloThread, REVIEW_AGENT)).toEqual(['edit', 'delete']);

    const sharedThread = makeThread(REVIEW_AGENT, [
      { id: 'r1', author: USER, body: '我来确认', createdAt: 2000 },
      { id: 'r2', author: REVIEW_AGENT, body: '好的', createdAt: 3000 },
    ]);
    expect(listCommentMenuActions(sharedThread, sharedThread, REVIEW_AGENT)).toEqual(['edit']);
    expect(listCommentMenuActions(sharedThread, sharedThread.replies[0]!, REVIEW_AGENT)).toEqual([]);
    expect(listCommentMenuActions(sharedThread, sharedThread.replies[1]!, REVIEW_AGENT)).toEqual(['edit', 'delete']);
  });

  it('未报名字的外部调用方既不能修改也不能删除任何评论', () => {
    const thread = makeThread(CLI_ANON);
    expect(listCommentMenuActions(thread, thread, CLI_ANON)).toEqual([]);
    expect(canResolveThread(CLI_ANON)).toBe(false);
  });

  it('仅未解决讨论允许回复', () => {
    expect(canReplyToThread({ resolvedAt: null })).toBe(true);
    expect(canReplyToThread({ resolvedAt: 5000 })).toBe(false);
  });
});
