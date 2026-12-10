import { afterEach } from 'vitest';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import { createSemanticRecordPort } from 'src/plugin-sdk/backend/semanticRecords';
import { registerDocumentTypeBackendHook, unregisterDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { createHostSemanticLayer } from '../../semantic-schema';

export const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
export function arrangeRecords(db: ReturnType<DatabaseService['getDb']>) {
  const project = createProjectLifecycle(db).create({ name: '样品管理' });
  const workspace = new WorkspaceService(db);
  const layer = createHostSemanticLayer(db);
  const tag = layer.defineTag({ name: '样品' }).id;
  const fields = createSemanticFieldPort(db, project, tag);
  const text = fields.create({ name: '品名', valueType: 'text' }).id;
  const number = fields.create({ name: '价格', valueType: 'number' }).id;
  const links = fields.create({ name: '参照', valueType: 'object_refs' }).id;
  const create = (name: string) =>
    workspace.createNode({ type: 'collection', name, projectId: project }).id;
  registerDocumentTypeBackendHook({
    docType: 'collection',
    displayName: '样品册',
    readRecordTagIds: () => [tag],
  });
  cleanup.push(() => unregisterDocumentTypeBackendHook('collection'));
  return {
    port: createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), project),
    containerId: create('春季'),
    otherContainerId: create('秋季'),
    layer,
    fields,
    workspace,
    tag,
    text,
    number,
    links,
    project,
    db,
  };
}

export function arrange(path = ':memory:') {
  const service = new DatabaseService(path);
  service.initialize();
  cleanup.push(() => service.close());
  return { ...arrangeRecords(service.getDb()), service };
}

export function claimFixture(agentId = 'reviewer') {
  const fixture = arrange();
  const {db,project} = fixture;
  const conversation = db.prepare('INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES(?,?,1,1)');
  const run = db.prepare("INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id,parent_run_id) VALUES(?,?,'agent','running',1,?,?)");
  for (const who of ['owner','peer','external']) conversation.run(who,project);
  run.run('root','owner','coordinator',null);
  run.run('owner-run','owner',agentId,'root');
  run.run('peer-run','peer',agentId,null);
  run.run('external-run','external',null,null);
  return fixture;
}
