import { describe, expect, it } from 'vitest';
import { ConversationNextRequest } from '../src/api-dtos';
import { MentionedAgentsSchema } from '../src/conversation/mentioned-agents';
import { ConversationUserMessagePayloadSchema } from '../src/conversation/message-metadata';

const mentioned = (index: number) => ({
  agent_id: `custom:agent-${index}`,
  name: `Agent ${index}`,
});

describe('MentionedAgentsSchema', () => {
  it('accepts 1 to 3 distinct user agents and keeps the id and send-time name', () => {
    expect(MentionedAgentsSchema.parse([mentioned(1), mentioned(2), mentioned(3)])).toEqual([
      mentioned(1),
      mentioned(2),
      mentioned(3),
    ]);
  });

  it('rejects empty, more than 3, duplicate ids and non-runtime ids', () => {
    expect(MentionedAgentsSchema.safeParse([]).success).toBe(false);
    expect(MentionedAgentsSchema.safeParse([
      mentioned(1),
      mentioned(2),
      mentioned(3),
      mentioned(4),
    ]).success).toBe(false);
    expect(MentionedAgentsSchema.safeParse([mentioned(1), mentioned(1)]).success).toBe(false);
    expect(MentionedAgentsSchema.safeParse([
      { agent_id: 'default', name: 'Linnya Agent' },
    ]).success).toBe(false);
  });

  it('enters request metadata and persisted user message payload alongside user_quote', () => {
    const metadata = {
      mentioned_agents: [mentioned(1)],
      user_quote: {
        items: [{
          quote_id: 'reference-11111111111111111111111111111111',
          plugin_id: 'platform',
          kind: 'text-selection',
          text: 'quoted text',
        }],
      },
    };
    expect(ConversationNextRequest.safeParse({
      conversation_id: 'conversation-1',
      new_events: [{
        type: 'user_input',
        timestamp: 1,
        content: '@Agent 1 hello',
        source: 'user',
        metadata,
      }],
    }).success).toBe(true);
    expect(ConversationNextRequest.safeParse({
      conversation_id: 'conversation-1',
      new_events: [{
        type: 'user_input',
        timestamp: 1,
        content: '@Agent 1 hello',
        source: 'user',
        metadata: { mentioned_agents: [mentioned(1), mentioned(1)] },
      }],
    }).success).toBe(false);
    expect(ConversationUserMessagePayloadSchema.parse(metadata)).toEqual(metadata);
  });
});
