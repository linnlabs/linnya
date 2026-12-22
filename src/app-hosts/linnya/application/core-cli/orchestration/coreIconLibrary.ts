import type Database from 'better-sqlite3';
import { CONVERSATION_IMAGE_MAX_BYTES } from '@app/schemas/conversation/attachment-ref';
import { ASSET_IMAGE_MAX_PIXELS } from 'src/domains/assets/definitions/imageAssetPolicy';
import { createSqliteIconLibrary, type IconLibrary } from 'src/domains/icon-library';

/** Core CLI 读写同一个工作区图标库；图标域规则与上限沿用现有组合。 */
export function createCoreIconLibrary(db: Database.Database): IconLibrary {
  return createSqliteIconLibrary(db, {
    maxBitmapBytes: CONVERSATION_IMAGE_MAX_BYTES,
    maxBitmapPixels: ASSET_IMAGE_MAX_PIXELS,
    now: Date.now,
  });
}
