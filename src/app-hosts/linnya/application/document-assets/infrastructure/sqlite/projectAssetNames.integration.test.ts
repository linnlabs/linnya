import { afterEach } from 'vitest';
import { defineProjectAssetNamesContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
import { DatabaseService } from 'src/electron-main/services/database';
import { registerDocumentAssetOwnership } from 'src/plugin-sdk/backend/documentAssetOwnership';
import { listProjectAssetOriginalNames } from '../../projectReads';

const service = new DatabaseService(':memory:');
afterEach(() => service.close());
defineProjectAssetNamesContract('SQLite', () => {
  service.initialize();
  const db = service.getDb();
  for (const id of ['p', 'q']) {
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,1,1)').run(id, id);
    db.prepare(
      "INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at) VALUES (?,?,'document',?,1,1)"
    ).run(id, id, id);
  }
  for (const id of ['shared', 'private', 'unnamed'])
    db.prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,?,'local',1)").run(
      id,
      `asset:${id}`
    );
  db.transaction(() => {
    registerDocumentAssetOwnership({
      database: db,
      documentId: 'p',
      assetIds: ['shared', 'unnamed'],
      usageHint: 'content',
      fileNames: { shared: '春季 扫描.png' },
    });
    registerDocumentAssetOwnership({
      database: db,
      documentId: 'p',
      assetIds: ['shared'],
      usageHint: 'content',
      fileNames: { shared: '第二次上传.png' },
    });
    registerDocumentAssetOwnership({
      database: db,
      documentId: 'q',
      assetIds: ['private', 'shared'],
      usageHint: 'content',
      fileNames: { private: '附件.jpg', shared: '目录.jpg' },
    });
  })();
  return (project, ids) => listProjectAssetOriginalNames(db, project, ids);
});
