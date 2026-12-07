import { withActionActor } from '../../../../../domains/action-ledger';
import { z } from 'zod';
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
  if (typeof revision !== 'number') {
    const request = z.object({kind:z.enum(['claim','release']),revision:z.number().int()}).parse(revision);
    const result = withActionActor({kind:'run',runId:`r-${process.pid}`,rootRunId:`r-${process.pid}`,parentRunId:null,
      conversationId:`dialog-${process.pid}`,toolCallId:null}, () => port.write({kind:request.kind,id,expectedRevision:request.revision}));
    process.send?.(result.kind);
    return;
  }
  const result = port.write({
    kind: 'set',
    id,
    expectedRevision: revision,
    cells: { [field]: { value: `${process.pid}-${revision}` } },
  });
  process.send?.(result.kind);
});
process.send?.('ready');
