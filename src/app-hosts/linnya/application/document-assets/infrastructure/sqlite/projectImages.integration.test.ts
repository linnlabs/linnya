import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, vi } from 'vitest';
import { defineProjectImagesContract } from '@linnya/plugin-host-contract/backend/__tests__/projectImagesContract';
import * as databaseRuntime from 'src/electron-main/services/database';
import * as pathManager from 'src/shared/utils/pathManager';
import { listProjectImages, readProjectImageThumbnail } from '@plugin/backend/projectReadRuntime';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { ensureManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createSqliteDocumentAssetOwnership } from '../../index';

const service = new databaseRuntime.DatabaseService(':memory:');
let directory: string;
afterEach(async () => {
  vi.restoreAllMocks();
  service.close();
  await rm(directory, { recursive: true, force: true });
});
defineProjectImagesContract('SQLite Host', async () => {
  directory = await mkdtemp(join(tmpdir(), 'project-images-'));
  service.initialize();
  vi.spyOn(databaseRuntime, 'getDatabaseService').mockReturnValue(service);
  vi.spyOn(pathManager, 'getAppDataPath').mockReturnValue(directory);
  const db = service.getDb();
  db.exec(`INSERT INTO projects(id,name,created_at,updated_at) VALUES ('p','P',1,1),('q','Q',1,1);
    INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at) VALUES ('first','p','document','one',1,1),('second','p','document','two',1,1);
    INSERT INTO assets(id,uri,storage_status,media_type,created_at) VALUES ('b','asset:b','local','image/png',1),('c','asset:c','local','image/jpeg',1),
      ('other','asset:other','local','image/png',1),('pdf','asset:pdf','local','application/pdf',1),('unowned','asset:unowned','local','image/png',1);
    INSERT INTO project_asset_links(project_id,asset_id,created_at) VALUES ('p','b',1),('p','c',1),('q','other',1),('p','pdf',1)`);
  const { storeId } = ensureManagedImageStoreBinding({ db });
  const ingress = createManagedImageIngress({ appDataRoot: directory, storeId, maxImageBytes: 1000000, maxImagePixels: 1000000,
    ledger: createSqliteLocalImageAssetLedger({ db, createAssetId: () => 'a' }) });
  const bytes = await sharp({ create: { width: 512, height: 128, channels: 4, background: '#26f8' } }).png().toBuffer();
  await ingress.ingestImageBytes({ bytes });
  const ownership = createSqliteDocumentAssetOwnership(db);
  ownership.ensureOwnership({ documentId: 'first', assetId: 'a', usageHint: 'content', fileName: 'Scan_100%.png' });
  ownership.ensureOwnership({ documentId: 'second', assetId: 'c', usageHint: 'content', fileName: 'scan-100x.png' });
  const url = await readProjectImageThumbnail({ projectId: 'p', assetId: 'a' });
  if (!url) throw new Error('图片应可预览');
  expect(await sharp(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')).metadata()).toMatchObject({ format: 'png', width: 256, height: 64, hasAlpha: true });
  // 账本已登记但字节不可验证的条目仍可列出，缩略读取单独报告不可用。
  expect(await readProjectImageThumbnail({ projectId: 'p', assetId: 'b' })).toBeNull();
  return {
    list: listProjectImages, thumbnail: readProjectImageThumbnail,
    releaseDocumentImage: () => db.prepare("UPDATE workspace_nodes SET deleted_at=2 WHERE id='first'").run(),
  };
});
