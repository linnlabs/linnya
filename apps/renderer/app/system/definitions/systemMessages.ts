import type { ComputedRef } from 'vue';
import type { LinnyaLocale, MessageParams } from '@app/localization';
import type { SystemMessageKey } from './systemMessageCatalog';

export type { SystemMessageKey };

export type SystemMessageResolver = (
  key: SystemMessageKey,
  params?: MessageParams,
) => string;

export interface SystemLocalizationResult {
  readonly currentLocale: ComputedRef<LinnyaLocale>;
  readonly systemMessage: SystemMessageResolver;
}
