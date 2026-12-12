import type { ComputedRef } from 'vue';
import type { LinnyaLocale, MessageParams } from '@app/localization';
import type { KnowledgeBaseMessageKey } from './knowledgeBaseMessageCatalog';

export type { KnowledgeBaseMessageKey };

export type KnowledgeBaseMessageResolver = (
  key: KnowledgeBaseMessageKey,
  params?: MessageParams,
) => string;

export interface KnowledgeBaseLocalizationResult {
  readonly currentLocale: ComputedRef<LinnyaLocale>;
  readonly knowledgeBaseMessage: KnowledgeBaseMessageResolver;
}
