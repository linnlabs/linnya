import type { ComputedRef } from 'vue';
import type { LinnyaLocale, MessageParams } from '@app/localization';
import type { EditorMessageKey } from './editorMessageCatalog';

export type { EditorMessageKey };

export type EditorMessageResolver = (
  key: EditorMessageKey,
  params?: MessageParams,
) => string;

export interface EditorLocalizationResult {
  readonly currentLocale: ComputedRef<LinnyaLocale>;
  readonly editorMessage: EditorMessageResolver;
}
