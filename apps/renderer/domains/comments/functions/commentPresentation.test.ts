import { describe, expect, it } from 'vitest';
import type { DocumentCommentAuthor, DocumentCommentThread, JsonValue } from '@app/schemas';
import { parseMarkdownDocument } from '@linnya/markdown-document-core';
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

/** 从真实 `@linnya/markdown-document-core` 解析出的文档树提取用户可见纯文本，供对照验证。 */
function extractPlainTextFromParsedDoc(node: JsonValue): string {
  const chunks: string[] = [];
  const walk = (current: JsonValue): void => {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return;
    const type = typeof current.type === 'string' ? current.type : '';
    if (type === 'text' && typeof current.text === 'string') {
      chunks.push(current.text);
      return;
    }
    if ((type === 'inlineMath' || type === 'blockMath') && current.attrs && typeof current.attrs === 'object' && !Array.isArray(current.attrs)) {
      const latex = current.attrs.latex;
      if (typeof latex === 'string') chunks.push(latex);
      return;
    }
    if (type === 'image' && current.attrs && typeof current.attrs === 'object' && !Array.isArray(current.attrs)) {
      const alt = current.attrs.alt;
      if (typeof alt === 'string') chunks.push(alt);
      return;
    }
    if (Array.isArray(current.content)) {
      for (const child of current.content) walk(child);
      if (type === 'paragraph' || type === 'heading' || type === 'codeBlock' || type === 'blockquote') {
        chunks.push(' ');
      }
    }
  };
  walk(node);
  return chunks.join('').replace(/\s+/g, ' ').trim();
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

  it('收起态去标记与真实 @linnya/markdown-document-core 解析器纯文本逐条一致', () => {
    const samples: readonly { readonly name: string; readonly markdown: string }[] = [
      { name: '金额不误判为公式', markdown: '成本 $5 和 $10 差一倍' },
      { name: '标准行内公式', markdown: '面积公式 $a^2 + b^2 = c^2$ 成立' },
      { name: '块级公式', markdown: '$$\nE = mc^2\n$$' },
      { name: '行内代码保留下划线与星号', markdown: '`__init__` 和 `a*b*c`' },
      {
        name: '围栏代码块原样保留内部标记',
        markdown: '```ts\nconst x = a*b*c; // # not heading\n```',
      },
      { name: '标识符下划线不被吞掉', markdown: '检查 foo_bar_baz 和 max_retry_count' },
      { name: '嵌套强调', markdown: '***重要*** 与 **加粗*斜体*** 和 ~~**删除加粗**~~' },
      { name: '带强调的链接', markdown: '查看 [**定价页**](https://example.com/pricing) 说明' },
      { name: '列表与任务列表', markdown: '- [x] 已完成核对\n- 第二项包含 `limit = 60`' },
      { name: '中英文标点旁的强调', markdown: '这是**“重要”**内容，以及*（补充）*。' },
      { name: '非短写法边界保留原样', markdown: '支持 C++ 和 === 运算符' },
      { name: '标题与引用混合', markdown: '## 核对结果\n> ~~旧值 50~~ 请参考 @Linnya 的说明。' },
      { name: '金额与公式同句混排', markdown: '金额是 $50 和 $100，公式 $x_1 + y_2$ 成立。' },
      { name: '粗体包裹含星号的行内代码', markdown: '**粗体 `code *with* stars` 结尾**' },
      { name: '行内代码包裹链接与公式标记', markdown: '`[link](https://a.com)` 与 `$a+b$` 应原样保留' },
      { name: '下划线与高亮短写法及普通下划线斜体', markdown: '使用 ++下划线++ 和 ==高亮==，还有 _斜体_ 与 __加粗__' },
    ];

    for (const sample of samples) {
      const fromParser = extractPlainTextFromParsedDoc(parseMarkdownDocument(sample.markdown));
      const fromStripper = stripMarkdownToPlainText(sample.markdown);
      expect(fromStripper, sample.name).toBe(fromParser);
    }
  });
});
