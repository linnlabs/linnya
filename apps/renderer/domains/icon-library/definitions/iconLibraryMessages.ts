import type { MessageParams } from '@app/localization';
import type { IconLibraryMessageKey } from './iconLibraryMessageCatalog';

export type IconLibraryMessageResolver = (key: IconLibraryMessageKey, params?: MessageParams) => string;
