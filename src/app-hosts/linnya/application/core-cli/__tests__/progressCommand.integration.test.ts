import { afterEach, beforeEach, expect, it } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { prepareProgressCli } from '../orchestration/prepareProgressCli';

let service: DatabaseService;
let workspace: WorkspaceService;
let projectId: string;

beforeEach(() => {
  service = new DatabaseService(':memory:');
  service.initialize();
  workspace = new WorkspaceService(service.getDb());
  projectId = createProjectLifecycle(service.getDb()).create({ name: '季度报告' });
});
afterEach(() => service.close());

async function run(argv: readonly string[], project: string | null = projectId) {
  const prepared = prepareProgressCli(service.getDb(), argv);
  if (prepared.status !== 'ready') return { ...prepared.result, access: null };
  const result = await prepared.plan.execute({
    hostContext: {}, projectId: project ?? undefined, conversationId: 'talk', agentRunId: 'run', signal: new AbortController().signal,
  });
  return { ...result, access: prepared.plan.access.internalDataAccess };
}

it('指定后按文档身份跟着改名，换一份即替换，取消后文档还在；只有查看不需要写权限', async () => {
  const first = workspace.createNode({ type: 'document', projectId, name: '进展.md', parentId: null });
  const second = workspace.createNode({ type: 'document', projectId, name: '周报.md', parentId: null });
  expect(await run(['show'])).toMatchObject({ exitCode: 0, stdout: '{"progressDocument":null}\n', access: 'required' });
  expect(await run(['set', 'workspace:/进展.md'])).toMatchObject({
    exitCode: 0, access: 'write', stdout: `${JSON.stringify({ progressDocument: { documentId: first.id, locator: 'workspace:/进展.md' } })}\n`,
  });
  workspace.renameNode(first.id, '现状.md');
  expect((await run(['show'])).stdout).toContain('workspace:/现状.md');
  expect((await run(['set', 'workspace:/周报.md'])).stdout).toContain(second.id);
  expect((await run(['clear'])).stdout).toBe('{"progressDocument":null}\n');
  expect(workspace.getNode(second.id)?.name).toBe('周报.md');
});

it('不存在的路径、别的项目的文档、不是 Markdown 的节点和多余参数都被拒绝，原来的指定不变', async () => {
  const other = createProjectLifecycle(service.getDb()).create({ name: '新官网' });
  const current = workspace.createNode({ type: 'document', projectId, name: '进展.md', parentId: null });
  workspace.createNode({ type: 'document', projectId: other, name: '别处.md', parentId: null });
  workspace.createNode({ type: 'folder', projectId, name: '资料', parentId: null });
  await run(['set', 'workspace:/进展.md']);
  for (const locator of ['workspace:/没有.md', 'workspace:/别处.md', 'workspace:/资料']) {
    expect(await run(['set', locator]), locator).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('进展文档须为') });
  }
  expect(await run(['set', '进展.md'])).toMatchObject({ exitCode: 2 });
  expect(await run(['clear', '多余'])).toMatchObject({ exitCode: 2 });
  expect((await run(['show'])).stdout).toContain(current.id);
  expect(await run(['show'], null)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('没有所属项目') });
});
