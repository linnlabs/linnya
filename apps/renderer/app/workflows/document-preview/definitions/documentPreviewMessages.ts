import type { MessageParams } from '@app/localization';
import type { DocumentPreviewMessageKey } from './documentPreviewMessageCatalog';

export type { DocumentPreviewMessageKey };

export type DocumentPreviewMessageResolver = (
  key: DocumentPreviewMessageKey,
  params?: MessageParams,
) => string;
