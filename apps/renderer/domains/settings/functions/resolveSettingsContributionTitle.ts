import type { MessageParams } from '@app/localization';
import type { SettingsContribution } from '../definitions/settingsContribution';
import { SETTINGS_MESSAGE_FALLBACKS } from '../definitions/settingsMessageCatalog';
import type { SettingsMessageKey } from '../definitions/settingsMessages';

export function resolveSettingsContributionTitle(
  contribution: SettingsContribution,
  resolveTitle: SettingsContributionTitleResolver,
): string {
  const key = contribution.titleMessageKey;
  const fallback = isSettingsMessageKey(key)
    ? SETTINGS_MESSAGE_FALLBACKS[key]
    : contribution.title;

  return key ? resolveTitle(key, fallback) : contribution.title;
}

export type SettingsContributionTitleResolver = (
  key: string,
  fallback: string,
  params?: MessageParams,
) => string;

function isSettingsMessageKey(key: string | undefined): key is SettingsMessageKey {
  return key !== undefined && Object.prototype.hasOwnProperty.call(SETTINGS_MESSAGE_FALLBACKS, key);
}
