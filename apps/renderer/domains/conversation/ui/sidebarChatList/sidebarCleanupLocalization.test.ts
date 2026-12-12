import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalizationStore } from '@app/localization';
import { CONVERSATION_MESSAGE_CATALOG } from '../../definitions/conversationMessageCatalog';
import { useConversationLocalization } from '../useConversationLocalization';

beforeEach(() => {
  setActivePinia(createPinia());
  registerMessageCatalogs(CONVERSATION_MESSAGE_CATALOG);
  useLocalizationStore().setCurrentLocale('en-US');
});

afterEach(() => unregisterMessageCatalogOwner(CONVERSATION_MESSAGE_CATALOG.owner));

it.each([
  'conversation.sidebar.menu.retryCleanup',
  'conversation.sidebar.cleanupPending',
  'conversation.sidebar.cleanupRetry.title',
  'conversation.sidebar.cleanupRetry.message',
  'conversation.sidebar.cleanupRetry.confirm',
  'conversation.sidebar.cleanupRetry.success',
] as const)('%s resolves to English for a conversation awaiting cleanup', key => {
  const { conversationMessage } = useConversationLocalization();
  const message = conversationMessage(key, { title: 'Sprint review' });
  expect(message).toMatch(/[A-Za-z]/u);
  expect(message).not.toMatch(/\p{Script=Han}|\{title\}/u);
  if (key === 'conversation.sidebar.cleanupRetry.message' || key === 'conversation.sidebar.cleanupRetry.success') {
    expect(message).toContain('Sprint review');
  }
});
