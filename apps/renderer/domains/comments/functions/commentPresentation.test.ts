import { describe, expect, it } from 'vitest';
import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import {
  COMMENT_GROUP_FOLD_LIMIT,
  formatCommentAuthorName,
  getLastCommentReply,
  isAgentRepliedThread,
  listAgentRepliedThreadIds,
  partitionCommentThreads,
  resolveCommentTargetText,
  resolveVisibleGroupThreads,
  stripMarkdownToPlainText,
} from './commentPresentation';

const USER: DocumentCommentAuthor = { kind: 'user' };
const LINNYA: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: null,
  name: 'Linnya',
  conversationId: 'conv-1',
};
const REVIEW: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'review',
  name: '旧审阅',
  conversationId: 'conv-2',
};

function makeThread(
  id: string,
  overrides: Partial<DocumentCommentThread> = {},
): DocumentCommentThread {
  return {
    id,
    author: USER,
    body: `评论 ${id}`,
    createdAt: 1000,
    target: { part: 'p1', quote: null, label: `段落 ${id}`, excerpt: `摘录 ${id}` },
    anchor: 'current',
    resolvedAt: null,
    replies: [],
    ...overrides,
  };
}

describe('commentPresentation', () => {
  it('作者名称遵循用户/Agent 注册表回退/外部调用方规则', () => {
    const message = (key: string) =>
      key === 'comments.author.me' ? '我' : key === 'comments.author.externalFallback' ? 'Linnya CLI' : key;

    expect(formatCommentAuthorName(USER, { message })).toBe('我');
    expect(
      formatCommentAuthorName(REVIEW, {
        message,
        nameAuthor: author => (author.kind === 'agent' && author.agentId === 'review' ? '文字审阅' : null),
      }),
    ).toBe('文字审阅');
    // 已退役角色注册表返回空时退回评论里留的名字。
    expect(formatCommentAuthorName(REVIEW, { message, nameAuthor: () => null })).toBe('旧审阅');
    expect(formatCommentAuthorName({ kind: 'external', name: 'GitHub Bot', conversationId: null }, { message })).toBe(
      'GitHub Bot',
    );
    expect(formatCommentAuthorName({ kind: 'external', name: null, conversationId: null }, { message })).toBe(
      'Linnya CLI',
    );
  });

  it('判断“Agent 已回复”仅包含未解决且最后一条回复来自 Agent 的讨论', () => {
    const agentOpenedNoReply = makeThread('a1', { author: REVIEW, replies: [] });
    const agentReplied = makeThread('a2', {
      replies: [{ id: 'r1', author: LINNYA, body: '已核对', createdAt: 2000 }],
    });
    const userFollowedUp = makeThread('a3', {
      replies: [
        { id: 'r1', author: LINNYA, body: '要现在改吗？', createdAt: 2000 },
        { id: 'r2', author: USER, body: '先不改', createdAt: 3000 },
      ],
    });
    const resolvedAgentReplied = makeThread('r1', {
      resolvedAt: 4000,
      replies: [{ id: 'r1', author: LINNYA, body: '已改', createdAt: 2000 }],
    });

    expect(isAgentRepliedThread(agentOpenedNoReply)).toBe(false);
    expect(isAgentRepliedThread(agentReplied)).toBe(true);
    expect(isAgentRepliedThread(userFollowedUp)).toBe(false);
    expect(isAgentRepliedThread(resolvedAgentReplied)).toBe(false);
    expect(
      listAgentRepliedThreadIds([agentOpenedNoReply, agentReplied, userFollowedUp, resolvedAgentReplied]),
    ).toEqual(['a2']);
    expect(getLastCommentReply(userFollowedUp)?.id).toBe('r2');
    expect(getLastCommentReply(agentOpenedNoReply)).toBeNull();
  });

  it('列表拆分为未解决与已解决，且各自稳定把内容已删除的排在最后', () => {
    const threads = [
      makeThread('u-del', { anchor: 'deleted' }),
      makeThread('u-1', { anchor: 'current' }),
      makeThread('r-del', { anchor: 'deleted', resolvedAt: 9000 }),
      makeThread('u-2', { anchor: 'changed' }),
      makeThread('r-1', { anchor: 'current', resolvedAt: 8000 }),
      makeThread('u-del-2', { anchor: 'deleted' }),
    ];

    const result = partitionCommentThreads(threads);
    expect(result.unresolved.map(t => t.id)).toEqual(['u-1', 'u-2', 'u-del', 'u-del-2']);
    expect(result.resolved.map(t => t.id)).toEqual(['r-1', 'r-del']);
  });

  it('同一处超过 4 条收起后面的；要打开的在收起部分里时自动全部展开', () => {
    const six = ['t1', 't2', 't3', 't4', 't5', 't6'].map(id => makeThread(id));

    const folded = resolveVisibleGroupThreads(six, null, false);
    expect(folded.visible.map(t => t.id)).toEqual(['t1', 't2', 't3', 't4']);
    expect(folded.hiddenCount).toBe(6 - COMMENT_GROUP_FOLD_LIMIT);
    expect(folded.isExpanded).toBe(false);

    const activeInFirstFour = resolveVisibleGroupThreads(six, 't2', false);
    expect(activeInFirstFour.visible.length).toBe(4);
    expect(activeInFirstFour.hiddenCount).toBe(2);

    const activeInFolded = resolveVisibleGroupThreads(six, 't5', false);
    expect(activeInFolded.visible.map(t => t.id)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
    expect(activeInFolded.hiddenCount).toBe(0);
    expect(activeInFolded.isExpanded).toBe(true);

    const manualExpanded = resolveVisibleGroupThreads(six, null, true);
    expect(manualExpanded.visible.length).toBe(6);
    expect(manualExpanded.hiddenCount).toBe(0);
  });

  it('定位目标显示优先取选中原文，其次摘录，最后取位置名称', () => {
    expect(
      resolveCommentTargetText(
        {
          part: 'p1',
          quote: { start: 0, text: '原来的目录结构会保留', before: '', after: '' },
          label: '第 2 段',
          excerpt: '现在可以一次选中整个文件夹',
        },
        label => (typeof label === 'string' ? label : label.fallback ?? label.key),
      ),
    ).toBe('原来的目录结构会保留');

    expect(
      resolveCommentTargetText(
        { part: 'c1', quote: null, label: { key: 'slide.page', fallback: '第 3 页' }, excerpt: null },
        label => (typeof label === 'string' ? label : label.fallback ?? label.key),
      ),
    ).toBe('第 3 页');
  });

  it('收起态去掉 Markdown 标记并保留可读文字与标识符下划线', () => {
    const md = [
      '## 核对结果',
      '- 已核对 [定价页](https://example.com/pricing)，**60 次**与 `max_retry_count` 一致。',
      '> ~~旧值 50~~ 请参考 @Linnya 的说明。',
    ].join('\n');
    expect(stripMarkdownToPlainText(md)).toBe(
      '核对结果 已核对 定价页，60 次与 max_retry_count 一致。 旧值 50 请参考 @Linnya 的说明。',
    );
  });
});
