import { describe, expect, it } from 'vitest';
import type { MentionedAgent } from '@app/schemas';
import {
  filterMentionedAgentsInText,
  hasNonMentionText,
  splitMentionText,
} from './splitMentionText';

const REVIEWER: MentionedAgent = { agent_id: 'custom:1', name: '审稿' };
const SHORT_REVIEWER: MentionedAgent = { agent_id: 'custom:2', name: '审' };
const FACT_CHECKER: MentionedAgent = { agent_id: 'custom:3', name: '查证' };
const BOB: MentionedAgent = { agent_id: 'custom:4', name: 'Bob' };

describe('splitMentionText', () => {
  it('中文不带空格紧接正文时仍能切出 @ Agent', () => {
    expect(splitMentionText('@审稿看第二段', [REVIEWER])).toEqual([
      { kind: 'mention', agentId: 'custom:1', name: '审稿' },
      { kind: 'text', text: '看第二段' },
    ]);
  });

  it('两个名字互为前缀时先匹配更长的名字', () => {
    expect(splitMentionText('@审稿 再请 @审 看一眼', [SHORT_REVIEWER, REVIEWER])).toEqual([
      { kind: 'mention', agentId: 'custom:1', name: '审稿' },
      { kind: 'text', text: ' 再请 ' },
      { kind: 'mention', agentId: 'custom:2', name: '审' },
      { kind: 'text', text: ' 看一眼' },
    ]);
  });

  it('英文或数字结尾后紧跟字母数字不算命中，空格或标点后算命中', () => {
    expect(splitMentionText('@Bobby 和 @Bob2 都不是，但 @Bob 和 @Bob, 是', [BOB])).toEqual([
      { kind: 'text', text: '@Bobby 和 @Bob2 都不是，但 ' },
      { kind: 'mention', agentId: 'custom:4', name: 'Bob' },
      { kind: 'text', text: ' 和 ' },
      { kind: 'mention', agentId: 'custom:4', name: 'Bob' },
      { kind: 'text', text: ', 是' },
    ]);
  });

  it('不在名单里的 @某某 保持普通文字', () => {
    expect(splitMentionText('@审稿 和 @某某 一起看', [REVIEWER])).toEqual([
      { kind: 'mention', agentId: 'custom:1', name: '审稿' },
      { kind: 'text', text: ' 和 @某某 一起看' },
    ]);
  });

  it('filterMentionedAgentsInText 只保留正文里仍在的 Agent 并按出现顺序去重', () => {
    expect(filterMentionedAgentsInText('@查证 再问 @查证', [REVIEWER, FACT_CHECKER])).toEqual([
      FACT_CHECKER,
    ]);
    expect(filterMentionedAgentsInText('已全部删掉', [REVIEWER, FACT_CHECKER])).toBeUndefined();
  });

  it('hasNonMentionText 区分只有 @ 和有正文', () => {
    expect(hasNonMentionText('@审稿', [REVIEWER])).toBe(false);
    expect(hasNonMentionText('  @审稿  @查证  ', [REVIEWER, FACT_CHECKER])).toBe(false);
    expect(hasNonMentionText('@审稿 看第二段', [REVIEWER])).toBe(true);
    expect(hasNonMentionText('@审稿', [])).toBe(true);
  });
});
