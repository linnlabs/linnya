import Database from 'better-sqlite3';
import { CONVERSATION_IMAGE_MAX_BYTES } from '@app/schemas/conversation/attachment-ref';
import type { IconLibraryItem } from '@app/schemas/icon-library';
import { ASSET_IMAGE_MAX_PIXELS } from 'src/domains/assets/definitions/imageAssetPolicy';
import {
  createSqliteIconLibrary,
  getIconLibrarySchemaProviders,
  type IconLibrary,
  type IconLibraryItemResult,
} from '..';

export interface IconLibraryFixtureOptions {
  readonly maxBitmapBytes?: number;
  readonly maxBitmapPixels?: number;
  readonly start?: number;
}

export interface IconLibraryFixture {
  readonly db: Database.Database;
  readonly service: IconLibrary;
  setTime(time: number): void;
  advance(delta: number): void;
}

export function setupIconLibrary(options: IconLibraryFixtureOptions = {}): IconLibraryFixture {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const statement of getIconLibrarySchemaProviders().flatMap(provider => provider.getSchema())) {
    db.exec(statement);
  }
  let time = options.start ?? 1_000;
  let sequence = 0;
  const service = createSqliteIconLibrary(db, {
    maxBitmapBytes: options.maxBitmapBytes ?? CONVERSATION_IMAGE_MAX_BYTES,
    maxBitmapPixels: options.maxBitmapPixels ?? ASSET_IMAGE_MAX_PIXELS,
    now: () => time,
    newId: () => `icon-${++sequence}`,
  });
  return {
    db,
    service,
    setTime: value => { time = value; },
    advance: delta => { time += delta; },
  };
}

export function okItem(outcome: IconLibraryItemResult): IconLibraryItem {
  if (outcome.status !== 'ok') throw new Error(`expected ok, got ${outcome.code}`);
  return outcome.item;
}
