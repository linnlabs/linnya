import type { MessageParams } from '@app/localization';
import type { WindowCloseMessageKey } from './windowCloseMessageCatalog';

export type { WindowCloseMessageKey };

export type WindowCloseMessageResolver = (key: WindowCloseMessageKey, params?: MessageParams) => string;
