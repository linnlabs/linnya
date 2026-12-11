import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { createHostSemanticLayer } from '../../src/app-hosts/linnya/application/semantic-schema';
import {
  connectCdp,
  evaluate,
  findPage,
} from '../development/features/desktop-probe/infrastructure/cdpClient.mjs';
import { seedSemanticRetypeRecords } from './seedSemanticRetypeRecords';

// 只在新建的隐藏探针里造百万条合成记录。表和列通过真实的工作区、插件请求创建。
const probe = z
  .object({ workspaceDb: z.string(), cdpPort: z.number(), viteUrl: z.string() })
  .parse(JSON.parse(readFileSync(process.argv[2], 'utf8')));
assert(resolve(probe.workspaceDb).startsWith(resolve(tmpdir(), 'linnya-dev-probe') + sep));
const page = await findPage(probe.cdpPort, probe.viteUrl);
const cdp = await connectCdp(page.webSocketDebuggerUrl);
const db = new Database(probe.workspaceDb, { fileMustExist: true });
try {
  assert.equal(db.prepare('SELECT COUNT(*) FROM semantic_records').pluck().get(), 0);
  const project = z
    .string()
    .parse(db.prepare('SELECT id FROM projects ORDER BY created_at LIMIT 1').pluck().get());
  const create = { projectId: project, type: 'base', name: '报价.base', nameConflict: 'reject' };
  const created = await evaluate(
    cdp,
    'window.electronAPI["workspace:create-document"](' + JSON.stringify(create) + ')'
  );
  const {
    data: { documentId: table },
  } = z
    .object({ success: z.literal(true), data: z.object({ documentId: z.string() }) })
    .parse(created);
  const stored = db.prepare('SELECT content_json FROM base_documents WHERE node_id=?').pluck();
  const readLayout = (): unknown => JSON.parse(z.string().parse(stored.get(table)));
  const layout = z
    .object({
      tableTagId: z.string(),
      revision: z.number(),
      columns: z.array(z.object({ columnId: z.string() })).nonempty(),
    })
    .parse(readLayout());
  const tag = layout.tableTagId;
  const message = {
    op: 'columnChange',
    request: {
      containerId: table,
      tagId: tag,
      expectedLayoutRevision: layout.revision,
      kind: 'create',
      name: '报价',
      type: 'text',
      viewId: 'grid',
      generation: {
        kind: 'text',
        inputColumnIds: [layout.columns[0].columnId],
        template: '报价 {{1}}',
      },
    },
  };
  const added = await evaluate(
    cdp,
    'window.electronAPI["plugin:invoke"]("base","base:rows",' + JSON.stringify(message) + ')'
  );
  const {
    data: {
      result: { columnId: column },
    },
  } = z
    .object({
      success: z.literal(true),
      data: z.object({ ok: z.literal(true), result: z.object({ columnId: z.string() }) }),
    })
    .parse(added);
  db.prepare('INSERT INTO semantic_record_containers(id) VALUES(?)').run(table);
  const writer = 'benchmark-unrelated-note';
  db.prepare(
    "INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at) VALUES (?,?,'document','并发备注',1,1)"
  ).run(writer, project);
  createHostSemanticLayer(db).tagObject(
    { projectId: project, ref: { kind: 'document', id: writer }, expectedRevision: 0 },
    [tag]
  );
  seedSemanticRetypeRecords(db, table, tag, column, 1, 1_000_000);
  writeFileSync(
    process.argv[3],
    JSON.stringify({ project, table, column, layout: readLayout() }, null, 2)
  );
  console.log(table);
} finally {
  db.close();
  cdp.close();
}
