import type { ComputedRef } from 'vue';
import type { LinnyaLocale, MessageParams } from '@app/localization';
import type { WorkspaceMessageKey } from './workspaceMessageCatalog';

export type { WorkspaceMessageKey };

export type WorkspaceMessageResolver = (
  key: WorkspaceMessageKey,
  params?: MessageParams,
) => string;

export interface WorkspaceLocalizationResult {
  readonly currentLocale: ComputedRef<LinnyaLocale>;
  readonly workspaceMessage: WorkspaceMessageResolver;
}
