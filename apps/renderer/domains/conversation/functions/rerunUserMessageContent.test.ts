import { describe, expect, it } from 'vitest';
import type { UserMessageContent } from '../definitions/userMessageContent';
import { buildRerunUserMessageContent } from './rerunUserMessageContent';

const ORIGINAL: UserMessageContent = {
  text: '@审稿 看第二段，@查证 核对第三段',
  mentionedAgents: [
    { agent_id: 'custom:review', name: '审稿' },
    { agent_id: 'custom:check', name: '查证' },
  ],
};

describe('buildRerunUserMessageContent', () => {
  it('编辑删掉 @审稿 后，名单跟着去掉审稿只留查证', () => {
    const edited = buildRerunUserMessageContent(ORIGINAL, {
      action: 'edit',
      command: {
        messageId: 'm1',
        text: '@查证 核对第三段',
        attachmentSelection: { mode: 'preserve' },
      },
    });
    expect(edited.text).toBe('@查证 核对第三段');
    expect(edited.mentionedAgents).toEqual([{ agent_id: 'custom:check', name: '查证' }]);
  });

  it('编辑把所有 @ 都删掉后，不再携带 mentionedAgents', () => {
    const edited = buildRerunUserMessageContent(ORIGINAL, {
      action: 'edit',
      command: {
        messageId: 'm1',
        text: '直接润色这段话',
        attachmentSelection: { mode: 'preserve' },
      },
    });
    expect(edited.mentionedAgents).toBeUndefined();
  });

  it('重新生成原样保留原来的 mentionedAgents', () => {
    const regenerated = buildRerunUserMessageContent(ORIGINAL, { action: 'regenerate' });
    expect(regenerated).toEqual(ORIGINAL);
  });
});
