import assert from 'node:assert/strict';
import { DatabaseService } from '../../src/electron-main/services/database';
import { listProjectAssetOriginalNames } from '../../src/app-hosts/linnya/application/document-assets/projectReads';

const service = new DatabaseService(':memory:');
try {
  service.initialize();
  const db = service.getDb();
  db.exec(`INSERT INTO projects(id,name,created_at,updated_at) VALUES ('p','样品',1,1);
    WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<100000)
    INSERT INTO assets(id,uri,storage_status,created_at) SELECT i,'asset:'||i,'local',1 FROM seq;
    INSERT INTO project_asset_links(project_id,asset_id,created_at) SELECT 'p',id,1 FROM assets;
    INSERT INTO project_asset_upload_names SELECT 'p',id,'样品-'||id||'.png' FROM assets`);
  const ids = Array.from({ length: 200 }, (_, i) => String(1 + i * 499));
  const ms: number[] = [];
  for (let i = 0; i < 23; i++) {
    const start = performance.now();
    assert.equal(Object.keys(listProjectAssetOriginalNames(db, 'p', ids)).length, ids.length);
    if (i >= 3) ms.push(performance.now() - start);
  }
  ms.sort((a, b) => a - b);
  console.log({ assets: 100000, requested: ids.length, p50Ms: ms[9], p95Ms: ms[18] });
} finally {
  service.close();
}
