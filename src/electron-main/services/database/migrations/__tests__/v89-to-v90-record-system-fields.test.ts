import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DatabaseService } from '../../../database';
import {
  createHostSemanticLayer,
  createSemanticFieldPort,
} from 'src/app-hosts/linnya/application/semantic-schema';
import { createProjectLifecycle } from 'src/domains/projects';
import { WorkspaceService } from '../../../workspace/workspace';
import { createSqliteRecordCollection } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';

it('旧库升级后可建系统列，没有账目的老行按留存的版本和更新时间补值', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'old-records-'));
  const path = join(directory, 'workspace.sqlite');
  const old = new DatabaseService(path),
    current = new DatabaseService(path);
  onTestFinished(async () => {
    old.close();
    current.close();
    await rm(directory, { recursive: true, force: true });
  });
  old.initialize();
  const db = old.getDb();
  const project = createProjectLifecycle(db).create({ name: '旧数据' });
  const book = new WorkspaceService(db).createDocument(project, '样品');
  const tag = createHostSemanticLayer(db).defineTag({ name: '样品' }).id;
  db.prepare('INSERT INTO semantic_record_container_tags(container_id,tag_id) VALUES(?,?)').run(
    book,
    tag
  );
  const row = createSqliteRecordCollection(db, project, {
    documents: { read: id => readWorkspaceDocumentIdentity(db, id) },
    acceptsRecords: () => true,
  }).create(book);
  db.exec(
    "DELETE FROM action_ledger_record_entries; UPDATE semantic_object_versions SET recorded_at=1000 WHERE object_kind='record'"
  );
  db.prepare(
    "UPDATE semantic_object_values SET updated_at=2000 WHERE object_kind='record' AND object_id=?"
  ).run(row.id);
  db.exec('DROP TABLE semantic_record_system_fields; PRAGMA user_version=89');
  old.close();
  current.initialize();

  const upgraded = current.getDb();
  const fields = createSemanticFieldPort(upgraded, project, tag);
  const created = fields.create({
    name: '创建时间',
    valueType: 'datetime',
    generated: 'created_time',
  }).id;
  const modified = fields.create({
    name: '修改时间',
    valueType: 'datetime',
    generated: 'modified_time',
  }).id;
  const editor = fields.create({ name: '修改人', valueType: 'actor', generated: 'modified_by' }).id;
  const stored = upgraded
    .prepare<
      [string],
      { value: string }
    >("SELECT json(property_values) AS value FROM semantic_object_values WHERE object_kind='record' AND object_id=?")
    .get(row.id);
  expect(JSON.parse(stored?.value ?? '')).toEqual({
    [created]: '1970-01-01T00:00:01.000Z',
    [modified]: '1970-01-01T00:00:02.000Z',
    [editor]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
  });
});
