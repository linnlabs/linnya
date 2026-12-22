import {
  formatAgentTimestamp,
  type DocumentCommentAuthor,
  type DocumentCommentLabel,
  type DocumentCommentThread,
} from '@app/schemas';

const EXCERPT_PREVIEW_LENGTH = 60;
const LIST_NOTICE = (remaining: number) => `还有 ${remaining} 条未显示。`;

function clip(text: string, max = EXCERPT_PREVIEW_LENGTH): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

function labelText(label: DocumentCommentLabel): string {
  return typeof label === 'string' ? label : label.fallback ?? label.key;
}

function whereText(thread: DocumentCommentThread): string {
  const label = labelText(thread.target.label);
  const excerpt = thread.target.excerpt ?? thread.target.quote?.text ?? null;
  if (!excerpt) return label;
  return thread.target.quote ? `${label}「${clip(excerpt)}」` : `${label}：${clip(excerpt)}`;
}

function anchorText(thread: DocumentCommentThread): string | null {
  if (thread.anchor === 'deleted') return '内容已删除';
  if (thread.anchor === 'changed') return '原文已改动';
  return null;
}

function statusSuffix(thread: DocumentCommentThread): string {
  const anchor = anchorText(thread);
  return anchor ? `  [${anchor}]` : '';
}

export type CommentAuthorFormatter = (author: DocumentCommentAuthor) => string;

/** 正文可以有空行，甚至有一行和条目标题长得一样；缩进后才分得清哪里是下一条。 */
function indent(body: string): string {
  return `  ${body.split('\n').join('\n  ')}`;
}

function threadBlock(thread: DocumentCommentThread, author: CommentAuthorFormatter): string {
  const time = formatAgentTimestamp(thread.createdAt);
  return [
    `${thread.id}  ${whereText(thread)}${statusSuffix(thread)}  ${author(thread.author)}  ${time}`,
    indent(thread.body),
    `  ${thread.replies.length} 条回复`,
  ].join('\n');
}

function threadDetail(thread: DocumentCommentThread, author: CommentAuthorFormatter): string {
  const lines = [
    `${thread.id}  ${whereText(thread)}${statusSuffix(thread)}  ${author(thread.author)}  ${formatAgentTimestamp(thread.createdAt)}  ${thread.resolvedAt === null ? '未解决' : '已解决'}`,
    indent(thread.body),
    `回复（${thread.replies.length}）：`,
  ];
  if (thread.replies.length === 0) lines.push('无');
  for (const reply of thread.replies) {
    lines.push(`- ${reply.id}  ${author(reply.author)}  ${formatAgentTimestamp(reply.createdAt)}`);
    lines.push(indent(reply.body));
  }
  return lines.join('\n');
}

/** 列表放不下时按整条截断，并明确还剩几条；连第一条都放不下时截短这一条，不丢编号。 */
export function formatCommentsList(input: {
  readonly threads: readonly DocumentCommentThread[];
  readonly maxCharacters: number;
  readonly json: boolean;
  readonly author: CommentAuthorFormatter;
}): string {
  const { threads, maxCharacters, json, author } = input;
  if (json) {
    const full = `${JSON.stringify({ threads })}\n`;
    if (full.length <= maxCharacters) return full;
    const included: DocumentCommentThread[] = [];
    for (const thread of threads) {
      const remaining = threads.length - included.length - 1;
      const candidate = `${JSON.stringify({
        threads: [...included, thread],
        ...(remaining > 0 ? { truncated: true, notice: LIST_NOTICE(remaining) } : {}),
      })}\n`;
      if (candidate.length <= maxCharacters) included.push(thread);
      else break;
    }
    const remaining = threads.length - included.length;
    return `${JSON.stringify({
      threads: included,
      truncated: true,
      notice: LIST_NOTICE(remaining),
    })}\n`;
  }

  if (threads.length === 0) return '没有评论。\n';
  const blocks = threads.map(thread => threadBlock(thread, author));
  const full = `${blocks.join('\n\n')}\n`;
  if (full.length <= maxCharacters) return full;
  const included: string[] = [];
  for (const block of blocks) {
    const remaining = blocks.length - included.length - 1;
    const candidate = `${[...included, block, LIST_NOTICE(remaining)].join('\n\n')}\n`;
    if (remaining >= 0 && candidate.length <= maxCharacters) included.push(block);
    else break;
  }
  if (included.length === 0) {
    const notice = LIST_NOTICE(blocks.length - 1);
    const room = Math.max(0, maxCharacters - notice.length - 2);
    const first = clip(blocks[0]!, room);
    return `${first}\n\n${notice}\n`;
  }
  const remaining = blocks.length - included.length;
  return `${[...included, LIST_NOTICE(remaining)].join('\n\n')}\n`;
}

export function formatCommentShow(input: {
  readonly thread: DocumentCommentThread;
  readonly maxCharacters: number;
  readonly json: boolean;
  readonly author: CommentAuthorFormatter;
}): string {
  const { thread, maxCharacters, json, author } = input;
  if (json) return `${JSON.stringify(thread)}\n`;
  const detail = `${threadDetail(thread, author)}\n`;
  if (detail.length <= maxCharacters) return detail;
  const notice = '输出已截短。\n';
  return `${clip(detail.trimEnd(), Math.max(0, maxCharacters - notice.length - 1))}\n${notice}`;
}
