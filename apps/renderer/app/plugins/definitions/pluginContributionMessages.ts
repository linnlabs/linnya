import type { MessageParams } from '@app/localization';
import type { PluginContributionMessageKey } from './pluginContributionMessageCatalog';

export type { PluginContributionMessageKey };

export type PluginContributionMessageResolver = (
  key: PluginContributionMessageKey,
  params?: MessageParams,
) => string;
