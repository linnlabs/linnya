import type { MessageParams } from '@app/localization';
import type { TableFillMessageKey } from './tableFillMessageCatalog';

export type { TableFillMessageKey };

export type TableFillMessageResolver = (
  key: TableFillMessageKey,
  params?: MessageParams,
) => string;
