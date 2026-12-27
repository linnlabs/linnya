import type { MessageParams } from '@app/localization';
import type { InboxMessageKey } from './inboxMessageCatalog';

export type { InboxMessageKey };

export type InboxMessageResolver = (key: InboxMessageKey, params?: MessageParams) => string;
