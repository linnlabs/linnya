import type { MessageParams } from '@app/localization';
import type { CustomAgentMessageKey } from './customAgentMessageCatalog';

export type CustomAgentMessageResolver = (key: CustomAgentMessageKey, params?: MessageParams) => string;
