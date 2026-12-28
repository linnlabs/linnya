import { describe, expect, it } from 'vitest';
import type { ConversationHistoryListItem } from '@app/schemas';
import {
  CLI_TOOL_SESSION_IDLE_MS,
  formatCliToolSessionTitle,
  listCliToolSessionCandidates,
} from './cliToolSession';
import { formatMessageTitle } from './formatMessageTitle';

function conversation(
  id: string,
  overrides: Partial<ConversationHistoryListItem> = {},
): ConversationHistoryListItem {
  return {
    conversation_id: id,
    title: id,
    created_at: 0,
    last_event_at: 1_000,
    event_count: 1,
    user_message_count: 1,
    project_id: 'project-1',
    is_pinned: false,
    selected_agent_id: null,
    origin: 'linnya_cli',
    ...overrides,
  };
}

describe('listCliToolSessionCandidates', () => {
  const now = 1_000 + CLI_TOOL_SESSION_IDLE_MS;

  it('同项目未超时的 CLI 会话按最近活动从新到旧，普通会话和其他项目不参与', () => {
    const candidates = listCliToolSessionCandidates([
      conversation('older', { last_event_at: 1_500 }),
      conversation('newer', { last_event_at: 2_000 }),
      conversation('ordinary', { last_event_at: 3_000, origin: undefined }),
      conversation('other-project', { last_event_at: 3_000, project_id: 'project-2' }),
    ], { projectId: 'project-1', now });

    expect(candidates.map(candidate => candidate.conversation_id)).toEqual(['newer', 'older']);
  });

  it('刚好 30 分钟仍是候选，超过就不再是', () => {
    expect(listCliToolSessionCandidates([conversation('edge')], { projectId: 'project-1', now }))
      .toHaveLength(1);
    expect(listCliToolSessionCandidates([conversation('stale')], { projectId: 'project-1', now: now + 1 }))
      .toHaveLength(0);
  });
});

describe('外部入口新建会话的标题', () => {
  it('工具调用：调用方加本机日期和分钟；调用方没报名字时用入口名', () => {
    const timestamp = new Date(2026, 10, 24, 9, 5).getTime();
    expect(formatCliToolSessionTitle(timestamp)).toBe('Linnya CLI · 2026-11-24 09:05');
    expect(formatCliToolSessionTitle(timestamp, 'Codex')).toBe('Codex · 2026-11-24 09:05');
  });

  it('send：消息第一行的开头，过长截断，不把换行和连续空白带进标题', () => {
    expect(formatMessageTitle('做一份咖啡烘焙入门的演示稿')).toBe('做一份咖啡烘焙入门的演示稿');
    expect(formatMessageTitle('  调研  三家供应商\n要求：只看 2026 年的数据')).toBe('调研 三家供应商');
    expect(formatMessageTitle('字'.repeat(60))).toBe(`${'字'.repeat(40)}…`);
  });
});
