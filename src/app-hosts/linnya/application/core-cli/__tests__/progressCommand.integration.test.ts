import { afterEach, beforeEach, expect, it } from 'vitest';
import { MarkdownDocumentService, writeMarkdownDocumentFromText } from 'src/domains/markdown';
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
  expect(await run(['show'])).toMatchObject({ exitCode: 0, stdout: '{"progressDocument":null,"status":null}\n', access: 'required' });
  expect(await run(['set', 'workspace:/进展.md'])).toMatchObject({
    exitCode: 0, access: 'write', stdout: `${JSON.stringify({ progressDocument: { documentId: first.id, locator: 'workspace:/进展.md', shownOnOverview: '' } })}\n`,
  });
  workspace.renameNode(first.id, '现状.md');
  expect((await run(['show'])).stdout).toContain('workspace:/现状.md');
  expect((await run(['set', 'workspace:/周报.md'])).stdout).toContain(second.id);
  expect((await run(['clear'])).stdout).toBe('{"progressDocument":null}\n');
  expect(workspace.getNode(second.id)?.name).toBe('周报.md');
});

it('指定和查看都回报用户在总览上看到的那一段，现状写进小标题下面时看得出来没显示', async () => {
  const document = workspace.createNode({ type: 'document', projectId, name: '进展.md', parentId: null });
  new MarkdownDocumentService(service.getDb()).createDocument(document.id, {
    type: 'doc',
    content: [{ type: 'rootBlock', attrs: { id: 'b1' }, content: [{ type: 'baseBlock', attrs: { id: 'b2', blockType: 'base' } }] }],
  });
  const write = (targetText: string) => writeMarkdownDocumentFromText({
    documentStore: new MarkdownDocumentService(service.getDb()), documentId: document.id, targetText, toolName: 'write_file',
    annotationAdmission: { author: 'ai', meta: { source: 'agent' } }, touchDocumentUpdatedAt: () => {},
  });
  await write('# 进展\n\n更新时间：今天\n\n## 现在到哪\n\n三份稿子都交回了。\n');
  expect(JSON.parse((await run(['set', 'workspace:/进展.md'])).stdout)).toMatchObject({ progressDocument: { shownOnOverview: '更新时间：今天' } });
  await write('# 进展\n\n三份稿子都交回了，等你定预算。\n\n## 细节\n\n开放时间已核对。\n');
  expect(JSON.parse((await run(['show'])).stdout)).toMatchObject({ progressDocument: { shownOnOverview: '三份稿子都交回了，等你定预算。' } });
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

it('无效的状态或说明在申请写权限前被拒绝，不覆盖已有判断', async () => {
  await run(['status', 'off_track', '上游暂停供货']);
  for (const headline of [' ', '一\n二', '长'.repeat(61)]) {
    expect(await run(['status', 'on_track', headline])).toMatchObject({ exitCode: 2, access: null });
  }
  expect(await run(['status', 'unknown', '正常'])).toMatchObject({ exitCode: 2 });
  expect(JSON.parse((await run(['show'])).stdout)).toMatchObject({ status: { health: 'off_track' } });
});
