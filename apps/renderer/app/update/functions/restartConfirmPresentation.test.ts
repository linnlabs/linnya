import { describe, expect, it } from 'vitest';
import { UPDATE_MESSAGE_CATALOG, UPDATE_MESSAGE_FALLBACKS } from '../definitions/updateMessageCatalog';
import { resolveRestartConfirmDescriptionKey } from './restartConfirmPresentation';

describe('resolveRestartConfirmDescriptionKey', () => {
  it('uses knowledge-only description without mentioning conversations or commands', () => {
    const key = resolveRestartConfirmDescriptionKey([
      { key: 'kb-1', kind: 'knowledge_ingestion', title: null },
    ]);
    expect(key).toBe('update.restartConfirm.description.knowledgeOnly');
    expect(UPDATE_MESSAGE_FALLBACKS[key]).not.toContain('对话');
    expect(UPDATE_MESSAGE_FALLBACKS[key]).not.toContain('命令');
    expect(UPDATE_MESSAGE_FALLBACKS[key]).toContain('知识库');
    expect(UPDATE_MESSAGE_CATALOG.catalogs['en-US']?.[key]).not.toMatch(/conversation|command/i);
    expect(UPDATE_MESSAGE_CATALOG.catalogs['en-US']?.[key]).toContain('knowledge base');
  });

  it('distinguishes every activity combination accurately', () => {
    const conv = { key: 'c1', kind: 'conversation' as const, title: 'A' };
    const cmd = { key: 'cmd1', kind: 'commands' as const, title: null };
    const kb = { key: 'kb1', kind: 'knowledge_ingestion' as const, title: null };

    expect(resolveRestartConfirmDescriptionKey([conv])).toBe('update.restartConfirm.description.conversationOnly');
    expect(resolveRestartConfirmDescriptionKey([cmd])).toBe('update.restartConfirm.description.commandsOnly');
    expect(resolveRestartConfirmDescriptionKey([conv, cmd])).toBe('update.restartConfirm.description');
    expect(resolveRestartConfirmDescriptionKey([conv, kb])).toBe('update.restartConfirm.description.conversationAndKnowledge');
    expect(resolveRestartConfirmDescriptionKey([cmd, kb])).toBe('update.restartConfirm.description.commandsAndKnowledge');
    expect(resolveRestartConfirmDescriptionKey([conv, cmd, kb])).toBe('update.restartConfirm.description.all');
  });
});
