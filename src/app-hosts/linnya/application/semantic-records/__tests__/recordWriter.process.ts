import { readDocumentRecordTag } from '../../../../../domains/semantic-layer';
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
  tagIds: container => {
    const tag = readDocumentRecordTag(db, container);
    return tag ? [tag] : [];
  },
});
process.on('message', (revision: unknown) => {
  if (typeof revision === 'object' && revision && 'createIn' in revision && typeof revision.createIn === 'string') {
    const result = port.write({kind:'create', positionKey:'a0', containerId:revision.createIn, expectedRevision:0, cells:{}});
    process.send?.(result.kind === 'written' ? result.receipt.id : result.kind);
    return;
  }
  if (typeof revision !== 'number') {
    const request = z.object({kind:z.enum(['claim','release','revoke','deliver']),revision:z.number().int()}).parse(revision);
    const { kind, revision: expectedRevision } = request;
    if (kind === 'revoke') {
      const result = withActionActor({ kind: 'user' }, () => port.revokeClaim({ id, expectedRevision, cells: { [field]: { value: '收回' } } }));
      process.send?.(result.kind);
      return;
    }
    if (kind === 'deliver') {
      const result = withActionActor({ kind: 'run', runId: 'inspect', rootRunId: 'inspect', parentRunId: null,
        conversationId: 'inspector', toolCallId: 'deliver' }, () => port.writeBatch([
        { kind: 'set', id, expectedRevision, cells: { [field]: { value: `交付-${expectedRevision}` } } },
        { kind: 'release', id, expectedRevision: expectedRevision + 1 },
      ]));
      process.send?.(result.kind === 'written' ? result.kind : result.failure.kind);
      return;
    }
    const result = withActionActor({kind:'run',runId:`r-${process.pid}`,rootRunId:`r-${process.pid}`,parentRunId:null,
      conversationId:`dialog-${process.pid}`,toolCallId:null}, () => port.write({kind,id,expectedRevision}));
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
