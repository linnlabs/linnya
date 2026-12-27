import type { MessageParams } from '@app/localization';
import type { WorkbenchMessageKey } from './workbenchMessageCatalog';

export type { WorkbenchMessageKey };
export type WorkbenchMessageResolver = (key: WorkbenchMessageKey, params?: MessageParams) => string;
