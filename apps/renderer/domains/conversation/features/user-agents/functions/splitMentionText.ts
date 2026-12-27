import type { MentionedAgent, MentionedAgents } from '@app/schemas';

export type MentionTextSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'mention'; readonly agentId: string; readonly name: string };

const ASCII_ALNUM_PATTERN = /^[A-Za-z0-9]$/;

function isAsciiAlnum(char: string | undefined): boolean {
  return char !== undefined && ASCII_ALNUM_PATTERN.test(char);
}

/**
 * 把消息正文按本次点名名单切成“普通文字 / @某个 Agent”片段。
 * 只认名单里的名字，长名字先匹配；中文直接接下文（如 `@审稿看第二段`）算命中，
 * 名字以 ASCII 字母或数字结尾且后紧跟 ASCII 字母或数字时（如名单有 `Bob` 而正文是 `@Bobby`）不算命中。
 */
export function splitMentionText(
  text: string,
  mentionedAgents?: readonly MentionedAgent[] | null,
): MentionTextSegment[] {
  if (text.length === 0) return [];
  if (!mentionedAgents || mentionedAgents.length === 0) {
    return [{ kind: 'text', text }];
  }

  // 去重后按名字长度倒序：两个名字互为前缀时（如 `审` 与 `审稿`），先匹配更长的那个。
  const seenNames = new Set<string>();
  const candidates: MentionedAgent[] = [];
  for (const agent of mentionedAgents) {
    if (!agent.name || seenNames.has(agent.name)) continue;
    seenNames.add(agent.name);
    candidates.push(agent);
  }
  if (candidates.length === 0) return [{ kind: 'text', text }];
  candidates.sort((left, right) => right.name.length - left.name.length);

  const segments: MentionTextSegment[] = [];
  let plainStart = 0;
  let index = 0;

  while (index < text.length) {
    if (text[index] === '@') {
      let matched: MentionedAgent | null = null;
      for (const candidate of candidates) {
        if (!text.startsWith(candidate.name, index + 1)) continue;
        const lastChar = candidate.name[candidate.name.length - 1];
        const nextChar = text[index + 1 + candidate.name.length];
        if (isAsciiAlnum(lastChar) && isAsciiAlnum(nextChar)) continue;
        matched = candidate;
        break;
      }

      if (matched) {
        if (index > plainStart) {
          segments.push({ kind: 'text', text: text.slice(plainStart, index) });
        }
        segments.push({
          kind: 'mention',
          agentId: matched.agent_id,
          name: matched.name,
        });
        index += 1 + matched.name.length;
        plainStart = index;
        continue;
      }
    }
    index += 1;
  }

  if (plainStart < text.length) {
    segments.push({ kind: 'text', text: text.slice(plainStart) });
  }
  return segments;
}

/** 过滤点名名单，只保留正文里仍然能按 `splitMentionText` 对上的 Agent（去重、按正文出现顺序）。 */
export function filterMentionedAgentsInText(
  text: string,
  mentionedAgents?: readonly MentionedAgent[] | null,
): MentionedAgents | undefined {
  if (!mentionedAgents || mentionedAgents.length === 0 || text.length === 0) return undefined;
  const segments = splitMentionText(text, mentionedAgents);
  const kept: MentionedAgent[] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    if (segment.kind !== 'mention' || seen.has(segment.agentId)) continue;
    seen.add(segment.agentId);
    kept.push({ agent_id: segment.agentId, name: segment.name });
  }
  return kept.length > 0 ? kept : undefined;
}

/** 除 @ Agent 标签与空白之外是否还有实质文字内容。 */
export function hasNonMentionText(
  text: string,
  mentionedAgents?: readonly MentionedAgent[] | null,
): boolean {
  if (text.trim().length === 0) return false;
  if (!mentionedAgents || mentionedAgents.length === 0) return true;
  return splitMentionText(text, mentionedAgents).some(
    segment => segment.kind === 'text' && segment.text.trim().length > 0,
  );
}
