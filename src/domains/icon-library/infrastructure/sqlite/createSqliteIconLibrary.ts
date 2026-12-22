import type Database from 'better-sqlite3';
import type { IconLibrary, IconLibraryOptions } from '../../definitions/iconLibrary';
import { createIconLibrary } from '../../orchestration/createIconLibrary';
import { createSharpIconImageProcessor } from '../image/createSharpIconImageProcessor';
import { createSharpIconPreviewRenderer } from '../image/createSharpIconPreviewRenderer';
import { createSqliteIconLibraryStore } from './createSqliteIconLibraryStore';

export function createSqliteIconLibrary(
  db: Database.Database,
  options: IconLibraryOptions,
): IconLibrary {
  return createIconLibrary({
    store: createSqliteIconLibraryStore(db),
    imageProcessor: createSharpIconImageProcessor(),
    previewRenderer: createSharpIconPreviewRenderer(),
    ...options,
  });
}
