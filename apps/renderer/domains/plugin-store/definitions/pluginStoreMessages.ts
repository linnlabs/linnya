import type { MessageParams } from '@app/localization';
import type { PluginStoreMessageKey } from './pluginStoreMessageCatalog';

export type { PluginStoreMessageKey };

export type PluginStoreMessageResolver = (
  key: PluginStoreMessageKey,
  params?: MessageParams,
) => string;
