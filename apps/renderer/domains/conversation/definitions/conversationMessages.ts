import type { ComputedRef } from 'vue';
import type { LinnyaLocale, MessageParams } from '@app/localization';
import type { ConversationMessageKey } from './conversationMessageCatalog';

export type { ConversationMessageKey };

export type ConversationMessageResolver = (
  key: ConversationMessageKey,
  params?: MessageParams
) => string;

export interface ConversationLocalizationResult {
  readonly currentLocale: ComputedRef<LinnyaLocale>;
  readonly conversationMessage: ConversationMessageResolver;
}
