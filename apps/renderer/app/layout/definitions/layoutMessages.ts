import type { MessageParams } from '@app/localization';
import type { LayoutMessageKey } from './layoutMessageCatalog';

export type { LayoutMessageKey };

export type LayoutMessageResolver = (
  key: LayoutMessageKey,
  params?: MessageParams,
) => string;
