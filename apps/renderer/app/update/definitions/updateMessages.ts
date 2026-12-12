import type { MessageParams } from '@app/localization';
import type { UpdateMessageKey } from './updateMessageCatalog';

export type { UpdateMessageKey };

export type UpdateMessageResolver = (
  key: UpdateMessageKey,
  params?: MessageParams,
) => string;
