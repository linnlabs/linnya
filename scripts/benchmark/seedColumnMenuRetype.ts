import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { installWorkspaceMutationPublisher } from '../../src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { createHostSemanticLayer } from '../../src/app-hosts/linnya/application/semantic-schema';
import { initialLayout } from '../../packages/plugins/base/src/backend/features/baseDocument/initialLayout';
import { changeColumn } from '../../packages/plugins/base/src/backend/features/columnManagement/manageColumns';
import { readStoredContent } from '../../packages/plugins/base/src/backend/features/baseDocument/content';
import { seedSemanticRetypeRecords } from './seedSemanticRetypeRecords';

// 入参是新建隐藏 Desktop 探针的 up JSON。本夹具只写系统临时目录里的空表格工作区。
const probe = z
  .object({ workspaceDb: z.string() })
  .parse(JSON.parse(readFileSync(process.argv[2], 'utf8')));
assert(resolve(probe.workspaceDb).startsWith(resolve(tmpdir(), 'linnya-dev-probe') + sep));
const db = new Database(probe.workspaceDb, { fileMustExist: true });
try {
  assert.equal(db.prepare('SELECT COUNT(*) FROM semantic_records').pluck().get(), 0);
  const project = z
    .string()
    .parse(db.prepare('SELECT id FROM projects ORDER BY created_at LIMIT 1').pluck().get());
  const table = 'benchmark-million-quotes';
  const layer = createHostSemanticLayer(db);
  const tag = layer.defineTag({ name: '百万记录基准' }).id;
  db.prepare(
    "INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at) VALUES (?,?,'base','报价.base',1,1)"
  ).run(table, project);
  const layout = initialLayout(db, project, tag);
  db.prepare('INSERT INTO base_documents(node_id,content_json) VALUES(?,?)').run(
    table,
    JSON.stringify(layout)
  );
  // 夹具在独立进程建表，布局通知没有订阅者；正式操作仍经 Desktop 的发布器。
  installWorkspaceMutationPublisher(() => undefined);
  const added = changeColumn(db, project, {
    containerId: table,
    tagId: tag,
    expectedLayoutRevision: 0,
    kind: 'create',
    name: '报价',
    type: 'text',
    viewId: 'grid',
    generation: {
      kind: 'text',
      inputColumnIds: [layout.columns[0].columnId],
      template: '报价 {{1}}',
    },
  });
  assert(added.ok);
  const column = added.result.columnId;
  db.prepare('INSERT INTO semantic_record_containers(id) VALUES(?)').run(table);
  const writer = 'benchmark-unrelated-note';
  db.prepare(
    "INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at) VALUES (?,?,'document','并发备注',1,1)"
  ).run(writer, project);
  layer.tagObject(
    { projectId: project, ref: { kind: 'document', id: writer }, expectedRevision: 0 },
    [tag]
  );
  seedSemanticRetypeRecords(db, table, tag, column, 1, 1_000_000);
  writeFileSync(
    process.argv[3],
    JSON.stringify({ project, table, column, layout: readStoredContent(db, table) }, null, 2)
  );
} finally {
  db.close();
}
