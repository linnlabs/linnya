import Database from 'better-sqlite3';
import { createSqliteRecordPort } from '../../../../../domains/semantic-layer/infrastructure/sqlite/records/createSqliteRecordPort';
import { createSqliteSemanticLayer } from '../../../../../domains/semantic-layer/infrastructure/sqlite/createSqliteSemanticLayer';
import { readWorkspaceDocumentIdentity } from '../../../../../features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { configureSqliteConnection } from '../../../../../infra/sqlite/connectionOnly';

const [path, project, id, field] = process.argv.slice(2);
const db = new Database(path);
configureSqliteConnection(db);
const documents = { read: (documentId: string) => readWorkspaceDocumentIdentity(db, documentId) };
const port = createSqliteRecordPort(db, project, createSqliteSemanticLayer(db, documents), {
  documents,
  acceptsRecords: type => type === 'collection',
  tagIds: () => [],
});
process.on('message', (revision: unknown) => {
  if (typeof revision !== 'number') throw new Error('缺少期望版本');
  const result = port.write({
    kind: 'set',
    id,
    expectedRevision: revision,
    cells: { [field]: { value: `${process.pid}-${revision}` } },
  });
  process.send?.(result.kind);
});
process.send?.('ready');
