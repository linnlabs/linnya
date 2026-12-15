import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DatabaseService } from '../../../database';
import {
  createHostSemanticLayer,
  createRecordUniquePort,
} from 'src/app-hosts/linnya/application/semantic-schema';
import { createProjectLifecycle } from 'src/domains/projects';
import { WorkspaceService } from '../../../workspace/workspace';
import { createSqliteRecordCollection } from 'src/domains/semantic-layer';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';

it('旧库重复记录原样升级，显式开启约束才报告冲突', async ({ onTestFinished }) => {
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
  const layer = createHostSemanticLayer(db);
  const field = layer.defineProperty({ name: '编号', valueType: 'text' }).id;
  const tag = layer.defineTag({ name: '样品', fields: [{ propertyId: field }] }).id;
  const rows = createSqliteRecordCollection(db, project, {
    documents: { read: id => readWorkspaceDocumentIdentity(db, id) },
    acceptsRecords: () => true,
  });
  for (const value of ['A', 'Ａ']) {
    const { id, revision } = rows.create(book);
    const write = {
      projectId: project,
      ref: { kind: 'record' as const, id },
      expectedRevision: revision,
    };
    const tagged = layer.tagObject(write, [tag]);
    layer.setValues({ ...write, expectedRevision: tagged.revision }, { [field]: value });
  }
  db.exec(
    'DROP TABLE semantic_record_unique_keys; DROP TABLE semantic_record_unique_rules; PRAGMA user_version=88'
  );
  old.close();
  current.initialize();
  const keys = createRecordUniquePort(current.getDb(), project, book);
  expect(keys.list()).toEqual([]);
  expect(() => keys.set(tag, field, { ignoreCase: false })).toThrow('1 条重复记录');
  expect(keys.list()).toEqual([]);
});
