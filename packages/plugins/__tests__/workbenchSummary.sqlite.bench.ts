import assert from 'node:assert/strict';
import { afterAll, beforeAll, bench } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { createConversationActivityPorts } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import { createWorkbenchPorts } from 'src/app-hosts/linnya/adapters/workbench';
import { readWorkbenchSummary, type WorkbenchPorts } from 'src/app-hosts/linnya/application/workbench';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { createBaseDocument } from '../base/src/backend/features/baseDocument/documentHook';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { projectWorkItems } from '../base/src/backend/features/projectManagement/workItems';
import { baseWorkspace } from './fixtures/baseProject';

let workspace: Awaited<ReturnType<typeof baseWorkspace>>;
let ports: WorkbenchPorts;

function addTasks(projectId: string) {
  const { db, context } = workspace;
  const { documentId: containerId } = createBaseDocument({ context, name: '任务.base', projectId, parentId: null });
  for (const spec of [
    { name: '状态', taskRole: 'status', type: 'status' },
    { name: '截止', taskRole: 'due', type: 'date' },
  ] as const) {
    const result = changeColumn(db, projectId, {
      ...spec, kind: 'create', containerId, viewId: null, expectedLayoutRevision: readLayout(db, containerId).revision,
      allowSimilar: true,
    });
    assert(result.ok, JSON.stringify(result));
  }
  const { columns } = readLayout(db, containerId);
  const status = columns.find(column => column.taskRole === 'status');
  const due = columns.find(column => column.taskRole === 'due');
  assert(status && due);
  const { records } = openBaseRecords({ db: workspace.hookDb, projectId });
  for (let i = 0; i < 24; i++) {
    const category = ['todo', 'doing', 'review', 'done'][i % 4];
    const option = status.options?.find(item => item.category === category);
    assert(option);
    const result = records.write({
      kind: 'create', containerId, expectedRevision: 0, positionKey: `row${i}`,
      cells: { [status.columnId]: { value: option.id }, [due.columnId]: { value: '2026-12-21' } },
    });
    assert.equal(result.kind, 'written');
  }
}

beforeAll(async () => {
  workspace = await baseWorkspace();
  const { db } = workspace;
  const projects = createProjectLifecycle(db);
  const ids = [workspace.projectId, ...Array.from({ length: 24 }, (_, i) => projects.create({ name: `项目${i}` }))];
  createWorkspaceWriteTransaction(db, () => {
    const chat = db.prepare('INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES (?,?,1,10)');
    const run = db.prepare(`INSERT INTO runs(id,conversation_id,kind,status,start_ts,updated_ts,agent_spec_id,metadata_json)
      VALUES (?,?,'agent',?,?,?,'default','{"lane":"foreground"}')`);
    for (let i = 0; i < 2000; i++) chat.run(`chat${i}`, ids[i % 25]);
    for (let i = 0; i < 7000; i++) run.run(`run${i}`, `chat${i % 2000}`, i >= 6975 ? 'running' : 'completed', i, i + 1);
    for (const projectId of ids) addTasks(projectId);
  })();
  ports = {
    ...createWorkbenchPorts(db, {
      activity: createConversationActivityPorts(db, { readControlPending: () => [] }),
      readMessageTail: async () => { throw new Error('没有问卷'); }, respond: async () => { throw new Error('只读'); },
      listSchedules: () => [], decisions: { listAwaitingUser: async () => [] }, delegations: { findByConversation: () => null },
      reportFailure: (_source, error) => { throw error; },
    }),
    workItems: () => [projectWorkItems(() => db, openBaseRecords)],
  };
  // 防止漏挂任务来源或读失败时测出虚假的低耗时。
  const summary = await readWorkbenchSummary(ports);
  assert.equal(summary.projects.length, 25);
  assert.equal(summary.needs_user_count, 300);
  assert.equal(summary.projects.flatMap(project => project.running).length, 25);
});

afterAll(() => workspace.close());
bench('25 个项目、2000 段对话、7000 次运行、600 条任务', async () => {
  await readWorkbenchSummary(ports);
}, { iterations: 30, warmupIterations: 5 });
bench('同一批项目停用任务来源', async () => {
  await readWorkbenchSummary({ ...ports, workItems: () => [] });
}, { iterations: 30, warmupIterations: 5 });
