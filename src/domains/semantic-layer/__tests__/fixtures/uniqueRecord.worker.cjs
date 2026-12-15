require('tsx/cjs');
const { parentPort, workerData } = require('node:worker_threads');
const Database = require('better-sqlite3');
const { createSqliteSemanticLayer, createSqliteRecordPort } = require('../../index.ts');
const { path, tag, field, value } = workerData;
const db = new Database(path);
const documents = { read: () => ({ projectId: 'p', nodeType: 'collection', deletedAt: null }) };
const records = createSqliteRecordPort(db, 'p', createSqliteSemanticLayer(db, documents), {
  documents,
  acceptsRecords: () => true,
  tagIds: () => [tag],
});
// 两个连接都完成准备之后再一起写，避免启动速度掩盖锁竞争。
parentPort.once('message', () => {
  const result = records.write({
    kind: 'create',
    expectedRevision: 0,
    containerId: 'book',
    positionKey: 'a0',
    cells: { [field]: { value } },
  });
  db.close();
  parentPort.postMessage(result.kind);
});
parentPort.postMessage('ready');
