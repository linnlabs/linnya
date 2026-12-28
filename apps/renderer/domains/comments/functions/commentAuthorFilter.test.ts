import { describe, expect, it } from 'vitest';
import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import {
  COMMENT_AUTHOR_FILTER_ALL,
  filterThreadsByAuthor,
  resolveCommentAuthorKey,
  shouldResetAuthorFilter,
  shouldResetAuthorFilterForThread,
  summarizeCommentAuthors,
} from './commentAuthorFilter';

const message = (key: string) =>
  key === 'comments.author.me' ? '我' : key === 'comments.author.externalFallback' ? 'Linnya CLI' : key;

const USER: DocumentCommentAuthor = { kind: 'user' };
const LOGIC_A: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'logicCheck',
  name: '逻辑检查',
  conversationId: null,
};
const LOGIC_RENAMED: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'logicCheck',
  name: '旧逻辑名',
  conversationId: null,
};
const DEFAULT_A: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: null,
  name: 'Linnya',
  conversationId: null,
};
const DEFAULT_B: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: null,
  name: 'Linnya Agent',
  conversationId: null,
};
const EXTERNAL_BOT: DocumentCommentAuthor = {
  kind: 'external',
  name: 'Claude Code',
  conversationId: null,
};
const EXTERNAL_UNNAMED: DocumentCommentAuthor = {
  kind: 'external',
  name: null,
  conversationId: null,
};

function makeThread(id: string, overrides: Partial<DocumentCommentThread> = {}): DocumentCommentThread {
  return {
    id,
    author: USER,
    body: `正文 ${id}`,
    createdAt: 1000,
    target: { part: `p-${id}`, quote: null, label: `段 ${id}`, excerpt: `摘 ${id}` },
    anchor: 'current',
    resolvedAt: null,
    replies: [],
    ...overrides,
  };
}

describe('commentAuthorFilter', () => {
  it('按第一条评论作者归组：同编号 Agent 合并、用户归为我、外部按名字、顺序按列表首次出现', () => {
    const nameAuthor = (author: DocumentCommentAuthor) => {
      if (author.kind !== 'agent') return null;
      if (author.agentId === null) return 'Linnya Agent';
      if (author.agentId === 'logicCheck') return '逻辑检查';
      return null;
    };
    const options = { nameAuthor, message };

    const threads = [
      // 已删除锚点的讨论在列表里排最后，因此其作者应按列表顺序排在后面。
      makeThread('deleted-first', { anchor: 'deleted', author: EXTERNAL_UNNAMED }),
      makeThread('t1', {
        author: LOGIC_A,
        replies: [{ id: 'r1', author: USER, body: '回复不影响归属', createdAt: 2000 }],
      }),
      makeThread('t2', { author: USER }),
      makeThread('t3', { author: LOGIC_RENAMED, resolvedAt: 3000 }),
      makeThread('t4', { author: EXTERNAL_BOT }),
      makeThread('t5', { author: DEFAULT_A }),
      makeThread('t6', { author: DEFAULT_B }),
    ];

    const groups = summarizeCommentAuthors(threads, options);
    expect(groups).toEqual([
      { key: 'agent:id:logicCheck', label: '逻辑检查', count: 2 },
      { key: 'user', label: '我', count: 1 },
      { key: 'external:Claude Code', label: 'Claude Code', count: 1 },
      { key: 'agent:name:Linnya Agent', label: 'Linnya Agent', count: 2 },
      { key: 'external:Linnya CLI', label: 'Linnya CLI', count: 1 },
    ]);

    expect(filterThreadsByAuthor(threads, COMMENT_AUTHOR_FILTER_ALL, options)).toBe(threads);
    expect(filterThreadsByAuthor(threads, 'agent:id:logicCheck', options).map(t => t.id)).toEqual(['t1', 't3']);
    expect(filterThreadsByAuthor(threads, 'agent:name:Linnya Agent', options).map(t => t.id)).toEqual(['t5', 't6']);
    expect(resolveCommentAuthorKey(LOGIC_A, options)).toBe(resolveCommentAuthorKey(LOGIC_RENAMED, options));
  });

  it('判断何时自动回到全部作者：作者清空、只剩一位作者、或外部选中筛选之外的讨论', () => {
    const options = { message };
    const threads = [
      makeThread('t1', { author: USER }),
      makeThread('t2', { author: LOGIC_A }),
    ];
    const twoGroups = summarizeCommentAuthors(threads, options);
    const oneGroup = summarizeCommentAuthors([threads[0]!], options);

    expect(shouldResetAuthorFilter(twoGroups, COMMENT_AUTHOR_FILTER_ALL)).toBe(false);
    expect(shouldResetAuthorFilter(twoGroups, 'user')).toBe(false);
    expect(shouldResetAuthorFilter(twoGroups, 'agent:id:structure')).toBe(true);
    expect(shouldResetAuthorFilter(oneGroup, 'user')).toBe(true);

    expect(shouldResetAuthorFilterForThread(threads, 't1', 'user', options)).toBe(false);
    expect(shouldResetAuthorFilterForThread(threads, 't2', 'user', options)).toBe(true);
    expect(shouldResetAuthorFilterForThread(threads, 't2', COMMENT_AUTHOR_FILTER_ALL, options)).toBe(false);
    expect(shouldResetAuthorFilterForThread(threads, 'missing', 'user', options)).toBe(false);
  });
});
