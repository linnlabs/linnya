import { matchesSearchQuery } from '@linnya/renderer-ui';
import type { CommentAgentChoice } from '../definitions/commentAgents';

/** 正文里的“@名字”。`start` 指 @，`end` 指名字之后。 */
export interface CommentAgentMention {
  readonly start: number;
  readonly end: number;
  readonly agentId: string;
}

/** 正在输入的 @：从 @ 到光标之间是用来筛选的文字。 */
export interface CommentAgentQuery {
  readonly start: number;
  readonly end: number;
  readonly choices: readonly CommentAgentChoice[];
}

const LATIN_WORD = /[A-Za-z0-9]/;

function isLatinWord(text: string, index: number): boolean {
  return LATIN_WORD.test(text.charAt(index));
}

function startsWithIgnoringCase(text: string, prefix: string): boolean {
  return text.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();
}

/** @ 前面紧挨着字母数字的是邮箱一类的文字，不是在叫 Agent。中文没有空格，前面是汉字照样算。 */
function startsMention(body: string, index: number): boolean {
  return body.charAt(index) === '@' && !isLatinWord(body, index - 1);
}

/** 这个 @ 后面是谁，不分大小写。几个名字都对得上时取最长的，“审阅助手”不会被当成“审阅”；英文名后面还接着字母的是另一个词。 */
function readMentionAt(
  body: string, start: number, choices: readonly CommentAgentChoice[], pickedAgentId: string | null,
): CommentAgentMention | null {
  const matched = choices.filter(({ name }) => (
    startsWithIgnoringCase(body.slice(start + 1), name) && !(isLatinWord(name, name.length - 1) && isLatinWord(body, start + 1 + name.length))
  ));
  const length = Math.max(...matched.map(({ name }) => name.length));
  const longest = matched.filter(({ name }) => name.length === length);
  const choice = longest.find(({ agentId }) => agentId === pickedAgentId) ?? longest[0];
  return choice ? { start, end: start + 1 + length, agentId: choice.agentId } : null;
}

/**
 * 正文交给了谁；一条评论只交给一个，取最前面的。
 * 菜单选的和手打的写出来一样，所以只看文字；`pickedAgentId` 只在两个 Agent 重名时用来分清是哪一个。
 */
export function findCommentAgentMention(
  body: string, choices: readonly CommentAgentChoice[], pickedAgentId: string | null = null,
): CommentAgentMention | null {
  for (let start = body.indexOf('@'); start >= 0; start = body.indexOf('@', start + 1)) {
    const mention = startsMention(body, start) ? readMentionAt(body, start, choices, pickedAgentId) : null;
    if (mention) return mention;
  }
  return null;
}

/** 光标前面有没有正在输入的 @，有的话名单里剩下谁。没有匹配的、正文里别处已经交给了一个 Agent 的，返回 null。 */
export function readCommentAgentQuery(
  body: string, caret: number, choices: readonly CommentAgentChoice[],
): CommentAgentQuery | null {
  const start = body.lastIndexOf('@', caret - 1);
  if (caret < 1 || start < 0 || !startsMention(body, start)) return null;
  const mention = findCommentAgentMention(body, choices);
  if (mention && mention.start !== start) return null;
  const query = body.slice(start + 1, caret);
  if (query.includes('\n')) return null;
  // 名字已经打完、接着写正文时不再是在找人：只有还能接成一个更长的名字才继续。
  const typedPast = mention !== null && caret > mention.end;
  const matches = choices.filter(({ name }) => (
    typedPast ? startsWithIgnoringCase(name, query) : query === '' || (query.trim() !== '' && matchesSearchQuery([name], query))
  ));
  return matches.length > 0 ? { start, end: caret, choices: matches } : null;
}

/** 把正在输入的 @ 换成“@名字 ”，返回新的正文和光标位置。后面已经有空格时不再多加一个。 */
export function insertCommentAgentMention(
  body: string, { start, end }: Pick<CommentAgentQuery, 'start' | 'end'>, name: string,
): { readonly body: string; readonly caret: number } {
  const rest = body.slice(end);
  const inserted = `@${name}${rest.startsWith(' ') ? '' : ' '}`;
  return { body: body.slice(0, start) + inserted + rest, caret: start + name.length + 2 };
}
