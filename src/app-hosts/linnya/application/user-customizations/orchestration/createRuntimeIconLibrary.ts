import type Database from 'better-sqlite3';
import { CONVERSATION_IMAGE_MAX_BYTES } from '@app/schemas/conversation/attachment-ref';
import { ASSET_IMAGE_MAX_PIXELS } from 'src/domains/assets/definitions/imageAssetPolicy';
import { createSqliteIconLibrary, type IconLibrary } from 'src/domains/icon-library';

/** 工作区图标库；位图上限与对话图片、素材图片一致。 */
export function createRuntimeIconLibrary(db: Database.Database): IconLibrary {
  return createSqliteIconLibrary(db, {
    maxBitmapBytes: CONVERSATION_IMAGE_MAX_BYTES,
    maxBitmapPixels: ASSET_IMAGE_MAX_PIXELS,
    now: Date.now,
  });
}
