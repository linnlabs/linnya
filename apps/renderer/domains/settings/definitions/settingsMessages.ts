import type { MessageParams } from '@app/localization';
import type { SettingsMessageKey } from './settingsMessageCatalog';

export type { SettingsMessageKey };

export type SettingsMessageResolver = (key: SettingsMessageKey, params?: MessageParams) => string;
