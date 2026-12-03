import { JsonValueSchema } from '@app/schemas';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canvasPluginMigrations, createCanvasDocumentRuntime, createCanvasBackendPlugin, readCanvasSelectionContext } from '@plugin/canvas/backend-test-support';
import { CanvasAgentReceiptQueryResultSchema, createCanvasPlainTextDocument, encodeCanvasHistorySession, CanvasCommitResultSchema, CanvasLayoutComputationSchema } from '@plugin/canvas/shared';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { DOCUMENT_REFERENCE_SCHEMAS, createDocumentReferenceOperations } from 'src/domains/document-references';
import { readWorkspaceDocumentIdentity, readWorkspaceDocumentLocation } from 'src/plugin-sdk/backend/workspaceDocumentProjection';
import { createProjectLifecycle } from 'src/domains/projects';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { installPluginHostTestRuntime, resetPluginHostTestRuntime } from 'src/plugin-sdk/backend/testRuntime';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { platformBackendPlugin } from 'src/app-hosts/linnya/plugin-registry/builtin/platform.backend';
import { installBackendRendererIntegrationPort, clearBackendRendererIntegrationPortForTesting } from 'src/app-hosts/linnya/desktop-capabilities';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { CONVERSATION_SCHEMAS } from 'src/app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { createConversationFileInputSession } from 'src/app-hosts/linnya/adapters/plugin-file-input';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 画布命令的执行上下文；输入文件与 Host 一样经会话文件暂存读取（暂存目录放在本次测试的会话目录里）。 */
function cliContext(root: string) {
  const temporaryDirectory = join(root, '.staging');
  mkdirSync(temporaryDirectory, { recursive: true });
  const signal = new AbortController().signal;
  const input = createConversationFileInputSession({
    conversationId: 'chat', temporaryDirectory, signal,
    admission: { withAdmission: async (_request, admitted) => admitted({ identity: deriveConversationWorkDirectoryIdentity('chat'), absolutePath: root, status: 'existing' }) },
  });
  return { hostContext: { databaseService: { getDb: () => db } }, projectId, conversationId: 'chat', agentRunId: 'run', signal, stageConversationFile: input.stage };
}
let db: Database.Database;
let runtime: ReturnType<typeof createCanvasDocumentRuntime>;
let projectId: string;
const push = vi.fn();
const text = (value: string) => ({ op: 'addText', content: createCanvasPlainTextDocument(value), width: 240, height: 120 });
// 手工驱动Renderer入口时也先完成read注册；关闭/崩溃后的旧view不能靠写入偷偷重建。
function commitInView(input: { documentId: string; viewId: string; requestId: string; operations: readonly unknown[] }) {
  runtime.read(input.documentId, projectId, input.viewId);
  return runtime.commit(input);
}
beforeEach(() => {
  db = new Database(':memory:'); db.pragma('foreign_keys = ON');
  for (const ddl of [...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS, ...CONVERSATION_SCHEMAS, ...ASSET_LEDGER_SCHEMAS]) db.exec(ddl);
  for (const migration of canvasPluginMigrations) migration.up(db);
  installPluginHostTestRuntime({ installedPluginIds: ['platform', 'canvas'], enabledPluginIds: ['platform', 'canvas'] });
  backendPluginRegistry.register(platformBackendPlugin);
  backendPluginRegistry.register(createCanvasBackendPlugin(), { allowPluginCli: true });
  push.mockClear();
  installBackendRendererIntegrationPort({
    publishTranscriptionProgress: vi.fn(), publishWorkspaceMutation: vi.fn(),
    publishPluginRendererPush: push, publishTodosChanged: vi.fn(), publishModelsChanged: vi.fn(), publishConversationActivityChanged: vi.fn(), publishPluginsChanged: vi.fn(),
  });
  projectId = createProjectLifecycle(db).create({ name: '画布测试' });
  runtime = createCanvasDocumentRuntime(db);
});
it('refreshes a closed canvas from a single committed version and keeps the sent snapshot immutable', () => {
  const id = runtime.create({ projectId, parentId: null, name: '发送.canvas' });
  db.prepare('INSERT INTO conversations(conversation_id,created_at,last_event_at,project_id) VALUES (?,1,1,?)').run('chat', projectId);
  commitInView({ documentId: id, viewId: 'view', requestId: 'add', operations: [text('旧正文')] });
  runtime.close(id, 'view');
  const first = readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'], conversationId: 'chat' });
  commitInView({ documentId: id, viewId: 'another', requestId: 'edit', operations: [{ op: 'update', id: 'c1', baseRevision: 1,
    patch: { data: { contentVersion: 1, content: createCanvasPlainTextDocument('最新正文') } } }] });
  const refreshed = readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'], conversationId: 'chat' });
  expect(refreshed.sequence).toBe(2); expect(refreshed.text).toContain('最新正文');
  expect(first.text).toContain('旧正文'); expect(first.sequence).toBe(1);
  expect(() => readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'], projectId: 'other-project' })).toThrow('其他项目');
  expect(() => readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'], projectId: null })).toThrow('项目');
  db.prepare('UPDATE conversations SET project_id = NULL WHERE conversation_id = ?').run('chat');
  expect(() => readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'], conversationId: 'chat' })).toThrow('项目');
});
it('sends only the committed deletion notice for an empty selection and rejects copying it', async () => {
  const id = runtime.create({ projectId, parentId: null, name: '删除.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'add', operations: [text('已选择')] });
  commitInView({ documentId: id, viewId: 'view', requestId: 'delete', operations: [{ op: 'delete', id: 'c1' }] });
  const context = readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'] });
  expect(context).toMatchObject({ sequence: 2, elementIds: [] });
  expect(context.text).toContain('已全部删除'); expect(context.text).not.toContain('已选择');
  const { readCanvasClipboard } = await import('@plugin/canvas/backend-test-support');
  expect(() => readCanvasClipboard(db, { documentId: id, elementIds: ['c1'] })).toThrow('没有可复制');
  runtime.undo({ documentId: id, viewId: 'view', requestId: 'undo-selected-deletion', direction: 'undo' });
  expect(readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1'] }).text).toContain('已选择');
});
it('refreshes a partially deleted selection using only remaining committed cards', () => {
  const id = runtime.create({ projectId, parentId: null, name: '部分.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'add', operations: [text('已删除'), text('仍存在')] });
  commitInView({ documentId: id, viewId: 'view', requestId: 'delete', operations: [{ op: 'delete', id: 'c1' }] });
  const context = readCanvasSelectionContext(db, { documentId: id, elementIds: ['c1', 'c2'] });
  expect(context.elementIds).toEqual(['c2']); expect(context.text).toContain('仍存在'); expect(context.text).not.toContain('已删除');
});
afterEach(async () => {
  runtime.dispose();
  await new Promise(resolve => setTimeout(resolve, 0));
  backendPluginRegistry.clear(); resetPluginHostTestRuntime(); clearBackendRendererIntegrationPortForTesting(); db.close();
});
it('creates, commits, closes and reopens through actual Host projection and current paths', () => {
  const id = runtime.create({ projectId, parentId: null, name: '讨论' });
  runtime.read(id, projectId, 'view');
  commitInView({ documentId: id, viewId: 'view', requestId: 'first', operations: [text('中文正文')] });
  expect(push).toHaveBeenCalledWith(expect.objectContaining({ channel: 'canvas:changed', payload: expect.objectContaining({ documentId: id, sequence: 1, sourceKind: 'user', changedElementCount: 1, committedAt: expect.any(Number) }) }));
  runtime.close(id, 'view');
  expect(runtime.read(id).elements).toHaveLength(1);
  expect(runtime.project(id)).toContain('中文正文');
  expect(db.prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id = ?').get(id)).toEqual({ text: '[c1] 中文正文' });
  const workspace = new WorkspaceService(db);
  workspace.renameNode(id, '重命名.canvas');
  expect(readWorkspaceDocumentLocation(db, id)?.path).toContain('重命名.canvas');
});

it('releases the actual Host view on Renderer loss and rejects writes that try to recreate it', () => {
  const id = runtime.create({ projectId, parentId: null, name: '重载.canvas' });
  const session = new AbortController();
  runtime.read(id, projectId, 'old-view', { rendererSessionId: 'old-window', signal: session.signal });
  runtime.commit({ documentId: id, viewId: 'old-view', requestId: 'before-reload', operations: [text('已保存')] });
  runtime.protect({ documentId: id, viewId: 'old-view', claims: [{ elementId: 'c1', fields: ['data'] }] });
  expect(runtime.editing.status(id, 'old-view').canUndo).toBe(true);
  session.abort();
  expect(runtime.editing.status(id, 'old-view')).toEqual({ canUndo: false, canRedo: false });
  expect(db.prepare('SELECT count(*) AS n FROM canvas_editing_claims WHERE view_id = ?').get('old-view')).toEqual({ n: 0 });
  expect(() => runtime.commit({ documentId: id, viewId: 'old-view', requestId: 'late-write', operations: [text('不得重新登记')] })).toThrow('视图已关闭');
  expect(runtime.read(id).elements).toHaveLength(1);
  runtime.read(id, projectId, 'new-view', { rendererSessionId: 'new-window', signal: new AbortController().signal });
  runtime.commit({ documentId: id, viewId: 'new-view', requestId: 'after-reload', operations: [text('重载后')] });
  expect(runtime.read(id).elements).toHaveLength(2);
});
it('keeps references atomic and hides moved targets without retargeting a reused name', () => {
  const workspace = new WorkspaceService(db);
  const target = workspace.createNode({ projectId, parentId: null, type: 'document', name: '资料' });
  const id = runtime.create({ projectId, parentId: null, name: '引用' });
  const operations = [{ op: 'addDocument', data: { documentId: target.id }, width: 240, height: 180 }];
  commitInView({ documentId: id, viewId: 'view', requestId: 'reference', operations });
  const refs = createDocumentReferenceOperations(db, { read: key => readWorkspaceDocumentIdentity(db, key) });
  expect(refs.listBacklinks(target.id)).toHaveLength(1);
  expect(() => commitInView({ documentId: id, viewId: 'view', requestId: 'bad', operations: [text('整批回滚'), { ...operations[0], data: { documentId: 'missing' } }] })).toThrow();
  expect(runtime.read(id).elements).toHaveLength(1);
  const otherProject = createProjectLifecycle(db).create({ name: '另一项目' });
  db.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run(otherProject, target.id);
  expect(runtime.project(id)).toContain('文档当前不可访问');
  expect(runtime.project(id)).not.toContain(target.id);
  expect(() => runtime.editing.commitAgent({ request: { documentId: id, requestId: 'wrong-project', operations: [text('不应写入')] }, actor: { projectId: otherProject, viewId: 'agent', source: { kind: 'agent', conversationId: 'chat', runId: 'run' } }, now: Date.now(), intent: 'apply' })).toThrow('其他项目');
  expect(runtime.read(id).elements).toHaveLength(1);
});

it('runs the real semantic CLI against Host SQLite with frozen scope, idempotent append and actual layout worker', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { executeCanvasCliCommand, createCanvasComputationRuntime, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-cli-test-'));
  const computation = createCanvasComputationRuntime({ workerPath: path.resolve('packages/plugins/canvas/dist/backend/canvas-computation-worker.cjs') });
  const id = runtime.create({ projectId, parentId: null, name: '命令.canvas' });
  let measureCalls = 0;
  // 测高像素由正式Electron worker门禁另验；此处检查Host作用域、异步编排、事务和真实Node布局。
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation, measurement: { async measureBatch(request) { measureCalls++; return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); },
      async measure(request) { return { width: request.width, height: 120 }; } }, rendering: { async render() { throw new Error('not a render test'); } } } };
  // 正式Plugin CLI只保证冻结identity与数据能力，不能伪装完整文件工具上下文让测试误过。
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  const run = async (argv: string[]) => {
    const prepared = cli.prepare({ argv, invocationId: 'invocation', conversationRoot: root });
    if (prepared.status === 'completed') return prepared.result;
    return prepared.plan.execute(context);
  };
  try {
    await writeFile(path.join(root, 'batch.json'), JSON.stringify([{ op: 'add', ref: '$a', text: '## 原文' }, { op: 'add', ref: '$b', text: '第二张' }, { op: 'connect', from: '$a', to: '$b' }, { op: 'arrange', algorithm: 'tree', elementIds: ['$a', '$b'] }]));
    const argv = ['apply', 'workspace:/命令.canvas', '--ops-file', 'batch.json', '--request-id', 'create'];
    const planned = cli.prepare({ argv, invocationId: 'scope', conversationRoot: root });
    expect(planned.status === 'ready' && planned.plan.access).toMatchObject({ internalDataAccess: 'write', conversationFiles: 'read' });
    const created = await run(argv); expect(created.exitCode, created.stdout).toBe(0); expect(created.stdout).toContain('committed'); expect(created.stdout).not.toContain(id);
    expect(runtime.read(id).elements).toHaveLength(3); expect(measureCalls).toBe(1);
    const beforeReceipt = runtime.read(id);
    const queriedReceipt = CanvasAgentReceiptQueryResultSchema.parse(JSON.parse((await run(['receipt', 'workspace:/命令.canvas', 'create'])).stdout));
    expect(queriedReceipt).toMatchObject({ documentId: 'workspace:/命令.canvas', receipt: { requestId: 'create', status: 'committed', commit: { documentId: 'workspace:/命令.canvas', sequence: beforeReceipt.sequence } } });
    expect(queriedReceipt.receipt?.commit?.results).toEqual(JSON.parse(created.stdout).results);
    expect(JSON.stringify(queriedReceipt)).not.toContain(id); expect(runtime.read(id)).toEqual(beforeReceipt);
    const foreignReceipt = await executeCanvasCliCommand({ kind: 'receipt', path: 'workspace:/命令.canvas', requestId: 'create' }, { ...context, conversationId: 'another-chat' }, root, services);
    expect(foreignReceipt).toMatchObject({ receipt: null });
    expect(await run(['receipt', 'workspace:/命令.canvas', 'not-created'])).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('"receipt":null') });
    const receipt = CanvasCommitResultSchema.pick({ requestId: true, sequence: true, refs: true, results: true }).strip();
    const createdValue: unknown = JSON.parse(created.stdout), retry = await run(argv);
    expect(receipt.parse(JSON.parse(retry.stdout))).toEqual(receipt.parse(createdValue));
    expect(JSON.parse(retry.stdout)).toMatchObject({ replayed: true, computation: null }); expect(measureCalls).toBe(1);
    expect(createdValue).toMatchObject({ replayed: false, computation: { origin: 'node-worker', requestId: 'create', algorithm: 'tree' } });
    const parseComputation = (value: unknown) => CanvasLayoutComputationSchema.parse(value);
    const createdEnvelope = JsonValueSchema.parse(createdValue);
    if (!createdEnvelope || typeof createdEnvelope !== 'object' || Array.isArray(createdEnvelope)) throw new Error('Expected CLI response');
    expect(parseComputation(createdEnvelope.computation).executionMs).toBeGreaterThan(0);
    const beforePreview = runtime.read(id);
    const layoutPreview = await run(['arrange', 'workspace:/命令.canvas', '--request-id', 'timing-preview', '--algorithm', 'grid', '--dry-run']);
    expect(layoutPreview.exitCode, layoutPreview.stdout).toBe(0);
    expect(JSON.parse(layoutPreview.stdout)).toMatchObject({ status: 'dry-run', replayed: false, computation: { origin: 'node-worker', requestId: 'timing-preview', sequence: beforePreview.sequence, algorithm: 'grid' } });
    expect(runtime.read(id)).toEqual(beforePreview);
    await writeFile(path.join(root, 'append.json'), JSON.stringify([{ op: 'update', id: 'c1', revision: runtime.read(id).elements.find(element => element.id === 'c1')!.revision, append: '只追加一次' }]));
    const append = ['apply', 'workspace:/命令.canvas', '--ops-file', 'append.json', '--request-id', 'append'];
    const first = await run(append); expect(first.exitCode).toBe(0);
    commitInView({ documentId: id, viewId: 'view', requestId: 'change-color', operations: [{ op: 'update', id: 'c1', baseRevision: runtime.read(id).elements.find(element => element.id === 'c1')!.revision, patch: { color: 'yellow' } }] });
    const appendReplay = await run(append); expect(receipt.parse(JSON.parse(appendReplay.stdout))).toEqual(receipt.parse(JSON.parse(first.stdout)));
    expect(JSON.parse(appendReplay.stdout)).toMatchObject({ replayed: true, computation: null });
    const shown = await run(['show', 'workspace:/命令.canvas', 'c1']);
    expect(shown.exitCode).toBe(0); expect(shown.stdout.match(/只追加一次/g)).toHaveLength(1);
    expect((await run([...append, '--approved'])).exitCode).not.toBe(0);
    const wrong = await executeCanvasCliCommand({ kind: 'read', path: 'workspace:/命令.canvas' }, { ...context, projectId: 'other' }, root, services).catch(error => error);
    expect(wrong).toMatchObject({ code: 'document_missing' });
    const workspace = new WorkspaceService(db);
    const target = workspace.createNode({ projectId, parentId: null, type: 'document', name: '项目资料.md' });
    workspace.createNode({ projectId, parentId: null, type: 'folder', name: '资料目录' });
    const outsideProject = createProjectLifecycle(db).create({ name: '其他项目资料' });
    workspace.createNode({ projectId: outsideProject, parentId: null, type: 'document', name: '仅外部.md' });
    await writeFile(path.join(root, 'document.json'), JSON.stringify([{ op: 'add', type: 'document', document: 'workspace:/项目资料.md', ref: '$source' }]));
    const documentArgs = ['apply', 'workspace:/命令.canvas', '--ops-file', 'document.json', '--request-id', 'document-card'];
    const beforeDocument = runtime.read(id);
    const dry = await run([...documentArgs, '--dry-run']); expect(dry.exitCode, dry.stdout).toBe(0); expect(dry.stdout).toContain('dry-run');
    expect(runtime.read(id)).toEqual(beforeDocument);
    const addedDocument = await run(documentArgs); expect(addedDocument.exitCode, addedDocument.stdout).toBe(0);
    expect(runtime.read(id).elements.filter(element => element.type === 'document')).toEqual([expect.objectContaining({ data: expect.objectContaining({ documentId: target.id }) })]);
    const documentReplay = await run(documentArgs); expect(receipt.parse(JSON.parse(documentReplay.stdout))).toEqual(receipt.parse(JSON.parse(addedDocument.stdout)));
    expect(JSON.parse(documentReplay.stdout)).toMatchObject({ replayed: true, computation: null });
    const beforeInvalid = runtime.read(id);
    for (const document of ['workspace:/资料目录', 'workspace:/仅外部.md']) {
      await writeFile(path.join(root, 'invalid-document.json'), JSON.stringify([{ op: 'add', text: '整批不能落盘' }, { op: 'add', type: 'document', document }]));
      const rejected = await run(['apply', 'workspace:/命令.canvas', '--ops-file', 'invalid-document.json', '--request-id', `invalid-${document}`]);
      expect(rejected.exitCode).not.toBe(0); expect(rejected.stdout).toContain('invalid_arguments'); expect(runtime.read(id)).toEqual(beforeInvalid);
    }
  } finally { await computation.dispose(); await rm(root, { recursive: true, force: true }); }
});

it('reads standalone queries from a genuinely read-only connection without creating runtime or migration writes', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises'); const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { readCanvasStandalone } = await import('@plugin/canvas/backend-test-support');
  const directory = await mkdtemp(path.join(tmpdir(), 'canvas-readonly-')); const file = path.join(directory, 'workspace.sqlite');
  const id = runtime.create({ projectId, parentId: null, name: '只读.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'readonly-source', operations: [text('可读不可写')] });
  const agent = runtime.editing.commitAgent({ request: { documentId: id, requestId: 'readonly-receipt', operations: [text('原始Agent回执')] }, actor: { projectId, viewId: 'agent', source: { kind: 'agent', conversationId: 'chat', runId: 'run' } }, now: Date.now() });
  if (agent.kind !== 'committed') throw new Error('expected committed fixture');
  await db.backup(file);
  const reader = new Database(file, { readonly: true, fileMustExist: true });
  try {
    expect(() => reader.prepare('DELETE FROM canvas_elements').run()).toThrow();
    expect(readCanvasStandalone(reader, projectId, { kind: 'read', path: 'workspace:/只读.canvas' })).toMatchObject({ sequence: 2, text: expect.stringContaining('可读不可写') });
    expect(readCanvasStandalone(reader, projectId, { kind: 'check', path: 'workspace:/只读.canvas' })).toMatchObject({ sequence: 2 });
    const receipt = CanvasAgentReceiptQueryResultSchema.parse(readCanvasStandalone(reader, projectId, { kind: 'receipt', path: 'workspace:/只读.canvas', conversationId: 'chat', requestId: 'readonly-receipt' }));
    expect(receipt.receipt?.commit).toEqual({ ...agent.commit, documentId: 'workspace:/只读.canvas' });
    expect(readCanvasStandalone(reader, projectId, { kind: 'receipt', path: 'workspace:/只读.canvas', conversationId: 'other-chat', requestId: 'readonly-receipt' })).toMatchObject({ receipt: null });
    expect(() => readCanvasStandalone(reader, 'other-project', { kind: 'receipt', path: 'workspace:/只读.canvas', conversationId: 'chat', requestId: 'readonly-receipt' })).toThrow();
  } finally { reader.close(); await rm(directory, { recursive: true, force: true }); }
});

it('holds images for durable pending approval and keeps the prior proposal when replacement admission fails', () => {
  db.prepare('INSERT INTO assets(id, uri, storage_status, created_at, size_bytes) VALUES (?, ?, ?, ?, ?)').run('pending-image', 'asset:pending-image', 'local', 1, 4096);
  const id = runtime.create({ projectId, parentId: null, name: '待确认.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'user-cards', operations: Array.from({ length: 20 }, (_, index) => text(`用户 ${index}`)) });
  const actor = { projectId, viewId: 'agent', source: { kind: 'agent' as const, conversationId: 'chat', runId: 'run' } };
  const propose = (requestId: string, assetId: string) => runtime.editing.commitAgent({ actor, now: 2, request: { documentId: id, requestId,
    operations: [{ op: 'addImage', data: { assetId, caption: '', alt: '', crop: null }, width: 240, height: 120 }, ...Array.from({ length: 20 }, (_, index) => ({ op: 'delete', id: `c${index + 1}`, baseRevision: 1 }))] } });
  const pending = propose('first', 'pending-image'); expect(pending.kind).toBe('pending');
  expect(runtime.pendingAssetIds(id)).toEqual(['pending-image']);
  expect(db.prepare('SELECT asset_id FROM document_asset_links WHERE document_node_id = ?').all(id)).toEqual([{ asset_id: 'pending-image' }]);
  expect(() => propose('replacement', 'missing-image')).toThrow();
  expect(runtime.editing.listGroups(id, 3)[0].pendingApproval?.requestId).toBe('first');
  expect(runtime.read(id).elements).toHaveLength(20);
  if (pending.kind !== 'pending') throw new Error('Expected pending batch');
  runtime.editing.resolveApproval({ documentId: id, viewId: 'view', requestId: 'deny', pendingId: pending.approval.id, decision: 'deny' }, 3);
  expect(runtime.pendingAssetIds(id)).toEqual([]);
});

it('revalidates the frozen project after asynchronous read-only computation', async () => {
  const { executeCanvasCliCommand } = await import('@plugin/canvas/backend-test-support');
  const id = runtime.create({ projectId, parentId: null, name: '异步作用域.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'scope-source', operations: [text('不能越界返回')] });
  const destination = createProjectLifecycle(db).create({ name: '移动目标' });
  const unused = async () => { throw new Error('Unexpected capability'); };
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = {
    runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { measurement: { measure: unused, measureBatch: unused }, rendering: { render: unused }, computation: { layout: unused, dispose: async () => {},
      async check() {
        db.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run(destination, id);
        return { sequence: 1, cardCount: 1, edgeCount: 0, overlapCount: 0, crossingCount: 0, overlaps: [], crossings: [], longEdges: [], outliers: [], note: '' };
      } } },
  };
  await expect(executeCanvasCliCommand({ kind: 'check', path: 'workspace:/异步作用域.canvas' }, { hostContext: { databaseService: { getDb: () => db } },
    projectId, conversationId: 'chat', agentRunId: 'run', signal: new AbortController().signal }, '/unused', services)).rejects.toMatchObject({ code: 'outside_project' });
});

it('rejects an in-flight Agent write against a disposed runtime and accepts it only through the new instance', () => {
  const id = runtime.create({ projectId, parentId: null, name: '重新启用.canvas' });
  const oldEditing = runtime.editing;
  const actor = { projectId, viewId: 'agent', source: { kind: 'agent' as const, conversationId: 'chat', runId: 'late' } };
  const late = { actor, now: Date.now(), request: { documentId: id, requestId: 'late-write', operations: [text('旧计算结果')] } };
  runtime.dispose();
  expect(() => oldEditing.commitAgent(late)).toThrow('停用');
  expect(db.prepare('SELECT sequence FROM canvas_documents WHERE node_id = ?').get(id)).toEqual({ sequence: 0 });
  runtime = createCanvasDocumentRuntime(db);
  expect(runtime.editing.commitAgent(late)).toMatchObject({ kind: 'committed', commit: { sequence: 1 } });
  expect(runtime.read(id).elements).toHaveLength(1);
});

it('confirms a lost restoration response without applying it twice and repeats only its captured-session notification', async () => {
  const id = runtime.create({ projectId, parentId: null, name: '恢复重试.canvas' });
  runtime.read(id, projectId, 'view');
  commitInView({ documentId: id, viewId: 'view', requestId: 'restore-source', operations: [text('恢复目标')] });
  runtime.versions.checkpoint({ documentId: id, reason: 'close' });
  const target = runtime.history.list(id)[0];
  commitInView({ documentId: id, viewId: 'view', requestId: 'before-restore', operations: [{ op: 'update', id: 'c1', baseRevision: 1, patch: { color: 'red' } }] });
  const request = { documentId: id, versionId: target.versionId, expectedCurrentVersionId: runtime.history.list(id)[0].versionId,
    clientSessionId: encodeCanvasHistorySession('view', '09e16e02-7dc9-41a7-b690-96f7a8815a45') };
  await runtime.history.restore(request);
  const restoredSequence = runtime.read(id).sequence;
  const card = runtime.read(id).elements[0];
  commitInView({ documentId: id, viewId: 'view', requestId: 'after-restore', operations: [{ op: 'update', id: 'c1', baseRevision: card.revision, patch: { color: 'green' } }] });
  const sequence = runtime.read(id).sequence;
  await runtime.history.restore(request);
  expect(runtime.read(id)).toMatchObject({ sequence, elements: [{ color: 'green' }] });
  const notifications = push.mock.calls.filter(([event]) => event.channel === 'canvas:restored');
  expect(notifications).toHaveLength(2);
  for (const [event] of notifications) expect(event.payload).toEqual({ documentId: id, clientSessionId: request.clientSessionId, sequence: restoredSequence });
  runtime.undo({ documentId: id, viewId: 'view', requestId: 'undo-after-restore', direction: 'undo' });
  runtime.undo({ documentId: id, viewId: 'view', requestId: 'undo-confirmed-restore', direction: 'undo' });
  expect(runtime.read(id).elements[0]).toMatchObject({ color: 'red' });
});

it('reports fresh Renderer arrangement computation and replays no-op receipts without pretending to recompute', async () => {
  const { createCanvasArrangementRuntime, createCanvasComputationRuntime } = await import('@plugin/canvas/backend-test-support');
  const path = await import('node:path');
  const computation = createCanvasComputationRuntime({ workerPath: path.resolve('packages/plugins/canvas/dist/backend/canvas-computation-worker.cjs') });
  const unused = async () => { throw new Error('Unexpected capability'); };
  const arrangement = createCanvasArrangementRuntime(db, runtime, { computation, measurement: { measure: unused, measureBatch: unused }, rendering: { render: unused } });
  const id = runtime.create({ projectId, parentId: null, name: '排布计时.canvas' });
  commitInView({ documentId: id, viewId: 'view', requestId: 'seed-layout', operations: [text('第一张'), text('第二张')] });
  try {
    const input = { documentId: id, viewId: 'view', requestId: 'layout-first', options: { algorithm: 'grid' }, operations: [] };
    const first = await arrangement.arrange(input);
    expect(first).toMatchObject({ replayed: false, computation: { requestId: 'layout-first', algorithm: 'grid', origin: 'node-worker' } });
    const after = runtime.read(id), noOpInput = { ...input, requestId: 'layout-noop' };
    const noOp = await arrangement.arrange(noOpInput);
    expect(noOp).toMatchObject({ replayed: false, computation: { requestId: 'layout-noop', sequence: after.sequence } });
    expect(noOp.computation?.executionMs).toBeGreaterThan(0); expect(runtime.read(id)).toEqual(after);
    const replay = await arrangement.arrange(noOpInput);
    expect(replay).toEqual({ commit: noOp.commit, diagnostics: [], computation: null, replayed: true });
    expect(runtime.read(id)).toEqual(after);
  } finally { arrangement.dispose(); await computation.dispose(); }
});
it('reports who changed what since a sequence or time, with last-modified source in read and show', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { executeCanvasCliCommand, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-changes-test-'));
  const id = runtime.create({ projectId, parentId: null, name: '改动.canvas' });
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} } as never,
      measurement: { async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); }, async measure(request) { return { width: request.width, height: 120 }; } },
      rendering: { async render() { throw new Error('not used'); } } } };
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  const run = async (argv: string[]) => {
    const prepared = cli.prepare({ argv, invocationId: 'invocation', conversationRoot: root });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute(context);
    return { exitCode: result.exitCode, value: JSON.parse(result.stdout) };
  };
  const revision = (cardId: string) => runtime.read(id).elements.find(element => element.id === cardId)!.revision;
  try {
    commitInView({ documentId: id, viewId: 'view', requestId: 'seed', operations: [text('保留'), text('将删除')] });
    const baseline = runtime.read(id).sequence;
    commitInView({ documentId: id, viewId: 'view', requestId: 'edit', operations: [{ op: 'update', id: 'c1', baseRevision: revision('c1'), patch: { color: 'yellow', x: 40 } }, { op: 'delete', id: 'c2', baseRevision: revision('c2') }, text('先加后删')] });
    commitInView({ documentId: id, viewId: 'view', requestId: 'drop', operations: [{ op: 'delete', id: 'c3', baseRevision: revision('c3') }] });
    await writeFile(path.join(root, 'agent.json'), JSON.stringify([{ op: 'add', text: 'Agent 写的' }]));
    expect((await run(['apply', 'workspace:/改动.canvas', '--ops-file', 'agent.json', '--request-id', 'agent'])).exitCode).toBe(0);
    const since = await run(['changes', 'workspace:/改动.canvas', '--after', String(baseline)]);
    expect(since.exitCode, JSON.stringify(since.value)).toBe(0);
    expect(since.value).toMatchObject({ fromSequence: baseline, complete: true, total: { added: 1, updated: 1, removed: 1 } });
    expect(since.value.changes).toEqual([
      expect.objectContaining({ id: 'c1', change: 'updated', fields: expect.arrayContaining(['color', 'x']), by: { kind: 'user' }, text: '保留' }),
      expect.objectContaining({ id: 'c2', change: 'removed', by: { kind: 'user' }, text: '将删除' }),
      expect.objectContaining({ id: 'c4', change: 'added', by: { kind: 'agent', currentConversation: true }, text: 'Agent 写的', at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/) }),
    ]);
    // 范围内先加后删的 c3 不出现在净变化里；范围外已存在后被删的 c2 照常报删除。
    expect(since.value.changes.map((change: { id: string }) => change.id)).not.toContain('c3');
    const all = await run(['changes', 'workspace:/改动.canvas', '--since', '2000-01-01 00:00']);
    expect(all.value).toMatchObject({ fromSequence: 0, complete: true, total: { added: 2, updated: 0, removed: 0 } });
    const read = await run(['read', 'workspace:/改动.canvas']);
    expect(read.value.text).toMatch(/\[c1\][^\n]*最后修改：用户 \d{4}-/); expect(read.value.text).toMatch(/\[c4\][^\n]*最后修改：Agent /);
    expect((await run(['show', 'workspace:/改动.canvas', 'c4'])).value.elements[0]).toMatchObject({ updatedBy: 'agent', updatedAt: expect.any(String) });
    expect((await run(['changes', 'workspace:/改动.canvas', '--after', '999'])).value.error).toMatchObject({ code: 'invalid_sequence' });
    expect((await run(['changes', 'workspace:/改动.canvas'])).value.error).toMatchObject({ code: 'missing_argument' });
    // 模拟日志已裁剪：当前序号远超保留窗口时，早于窗口的范围必须如实标为不完整。
    db.prepare('UPDATE canvas_documents SET sequence = sequence + 600 WHERE node_id = ?').run(id);
    expect((await run(['changes', 'workspace:/改动.canvas', '--after', String(baseline)])).value).toMatchObject({ complete: false, note: expect.stringContaining('read') });
    db.prepare('UPDATE canvas_documents SET sequence = sequence - 600 WHERE node_id = ?').run(id);
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('keeps named sections as one-level containers that fit their members through the semantic CLI', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { executeCanvasCliCommand, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-section-test-'));
  const id = runtime.create({ projectId, parentId: null, name: '分区.canvas' });
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} } as never,
      measurement: { async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); }, async measure(request) { return { width: request.width, height: 120 }; } },
      rendering: { async render() { throw new Error('not used'); } } } };
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  let request = 0;
  const apply = async (operations: unknown[]) => {
    await writeFile(path.join(root, 'ops.json'), JSON.stringify(operations));
    const prepared = cli.prepare({ argv: ['apply', 'workspace:/分区.canvas', '--ops-file', 'ops.json', '--request-id', `r${++request}`], invocationId: 'invocation', conversationRoot: root });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute(context);
    return { exitCode: result.exitCode, value: JSON.parse(result.stdout) };
  };
  const element = (cardId: string) => runtime.read(id).elements.find(item => item.id === cardId)! as import('@plugin/canvas/shared').CanvasCard;
  const inside = (cardId: string, sectionId: string) => {
    const card = element(cardId), section = element(sectionId);
    return card.x >= section.x && card.y >= section.y + 48 && card.x + card.width <= section.x + section.width && card.y + card.height <= section.y + section.height;
  };
  try {
    const created = await apply([{ op: 'add', type: 'section', title: '预算', ref: '$budget' }, { op: 'add', text: '房租上限', section: '$budget' }, { op: 'add', text: '一次性支出', section: '$budget' },
      { op: 'add', type: 'section', title: '房源', ref: '$homes', near: '$budget' }, { op: 'add', text: '朝阳两居', section: '$homes' }, { op: 'add', text: '区外的卡', near: '$homes' }]);
    expect(created.exitCode, JSON.stringify(created.value)).toBe(0);
    expect(element('c1')).toMatchObject({ type: 'section', data: { title: '预算' }, parentId: null });
    expect([element('c2').parentId, element('c3').parentId, element('c5').parentId, element('c6').parentId]).toEqual(['c1', 'c1', 'c4', null]);
    // 分区自动长到包住成员，成员不越界；区外的卡不压在任何分区上。
    for (const [card, section] of [['c2', 'c1'], ['c3', 'c1'], ['c5', 'c4']]) expect(inside(card, section), `${card} in ${section}`).toBe(true);
    const loose = element('c6'), homes = element('c4');
    expect(loose.x >= homes.x + homes.width || loose.y >= homes.y + homes.height || loose.x + loose.width <= homes.x).toBe(true);
    const read = (await apply([])).value;
    expect(read).toBeDefined();
    const projected = runtime.read(id);
    expect(projected.elements.filter(item => item.type === 'section')).toHaveLength(2);
    const { executeCanvasCliCommand: execute } = await import('@plugin/canvas/backend-test-support');
    const text = (await execute({ kind: 'read', path: 'workspace:/分区.canvas' }, context as never, root, services) as { text: string }).text;
    expect(text).toMatch(/- \[c1\] section[^\n]*\n  分区：预算\n  - \[c2\] text[^\n]*\n    房租上限/);
    // 只改归属：移到别的分区会排进该区，移出分区会挪到原区外。
    const moved = await apply([{ op: 'update', id: 'c3', revision: element('c3').revision, section: 'c4' }, { op: 'update', id: 'c2', revision: element('c2').revision, section: null }]);
    expect(moved.exitCode, JSON.stringify(moved.value)).toBe(0);
    expect(element('c3').parentId).toBe('c4'); expect(inside('c3', 'c4')).toBe(true);
    expect(element('c2').parentId).toBeNull(); expect(inside('c2', 'c1')).toBe(false);
    const renamed = await apply([{ op: 'update', id: 'c1', revision: element('c1').revision, title: '开销' }]);
    expect(renamed.exitCode).toBe(0); expect(element('c1')).toMatchObject({ data: { title: '开销' } });
    const wrong = await apply([{ op: 'update', id: 'c2', revision: element('c2').revision, title: 'x' }]); expect(wrong.value.error).toMatchObject({ code: 'invalid_arguments', message: 'title 只适用于分区。' });
    const nested = { message: '只能放进分区，分区本身不能再放进别的分区。' };
    expect((await apply([{ op: 'add', type: 'section', title: '套娃', section: 'c4' }])).value.error).toMatchObject(nested);
    expect((await apply([{ op: 'add', text: '放进卡里', section: 'c2' }])).value.error).toMatchObject(nested);
    // 删除分区只删分区：成员留在原位并离开分区。
    const before = { x: element('c5').x, y: element('c5').y };
    expect((await apply([{ op: 'delete', id: 'c4', revision: element('c4').revision }])).exitCode).toBe(0);
    expect(element('c5')).toMatchObject({ parentId: null, ...before }); expect(element('c3').parentId).toBeNull();
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('stores workspace tag ids on cards and reads, filters and follows merges through the semantic CLI', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { SEMANTIC_LAYER_SCHEMAS } = await import('src/domains/semantic-layer/infrastructure/sqlite/semanticLayer.schema');
  const { ACTION_LEDGER_SCHEMAS } = await import('src/domains/action-ledger/infrastructure/sqlite/actionLedger.schema');
  const { createSqliteSemanticLayer } = await import('src/domains/semantic-layer');
  for (const ddl of [...ACTION_LEDGER_SCHEMAS, ...SEMANTIC_LAYER_SCHEMAS]) db.exec(ddl);
  const layer = createSqliteSemanticLayer(db, { read: () => null });
  const pending = layer.defineTag({ name: '待查' }), evidence = layer.defineTag({ name: '证据' }), budget = layer.defineTag({ name: '预算' });
  const { executeCanvasCliCommand, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-tag-test-'));
  const id = runtime.create({ projectId, parentId: null, name: '标签.canvas' });
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} } as never,
      measurement: { async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); }, async measure(request) { return { width: request.width, height: 120 }; } },
      rendering: { async render() { throw new Error('not used'); } } } };
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  let request = 0;
  const run = async (argv: string[]) => {
    const prepared = cli.prepare({ argv, invocationId: 'invocation', conversationRoot: root });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute(context);
    return { exitCode: result.exitCode, value: JSON.parse(result.stdout) };
  };
  const apply = async (operations: unknown[]) => {
    await writeFile(path.join(root, 'ops.json'), JSON.stringify(operations));
    return run(['apply', 'workspace:/标签.canvas', '--ops-file', 'ops.json', '--request-id', `t${++request}`]);
  };
  const element = (cardId: string) => runtime.read(id).elements.find(item => item.id === cardId)! as import('@plugin/canvas/shared').CanvasCard;
  try {
    const created = await apply([{ op: 'add', text: '房租上限', tags: ['证据', '证据'], status: '待查' }, { op: 'add', text: '押金一次性', tags: ['预算', '证据'] }, { op: 'add', text: '通勤' }]);
    expect(created.exitCode, JSON.stringify(created.value)).toBe(0);
    // 卡片只存工作区标签 ID，名称不进画布内容。
    expect(element('c1')).toMatchObject({ tags: [evidence.id], status: pending.id });
    expect(element('c2').tags).toEqual([budget.id, evidence.id]);
    expect(element('c3')).not.toHaveProperty('tags');
    const read = (await run(['read', 'workspace:/标签.canvas'])).value.text as string;
    expect(read).toMatch(/\[c1\] text[^\n]* 状态：待查 标签：#证据/);
    expect((await run(['show', 'workspace:/标签.canvas', 'c2'])).value.elements[0]).toMatchObject({ tags: ['预算', '证据'] });
    const ids = (value: { matches: { id: string }[] }) => value.matches.map(match => match.id);
    expect(ids((await run(['find', 'workspace:/标签.canvas', '--tag', '证据'])).value)).toEqual(['c1', 'c2']);
    expect(ids((await run(['find', 'workspace:/标签.canvas', '--status', '待查'])).value)).toEqual(['c1']);
    expect(ids((await run(['find', 'workspace:/标签.canvas', '押金', '--tag', '证据'])).value)).toEqual(['c2']);
    expect(ids((await run(['find', 'workspace:/标签.canvas', '#预算'])).value)).toEqual(['c2']);
    expect((await run(['find', 'workspace:/标签.canvas', '--tag', '证据们'])).value.error).toMatchObject({ message: '没有标签“证据们”；相近的有：证据。' });
    // 不存在的标签整批拒绝，提示用 Core CLI 新建；画布不新建标签。
    const missing = await apply([{ op: 'update', id: 'c3', revision: element('c3').revision, tags: ['假设'] }]);
    expect(missing.value.error).toMatchObject({ message: expect.stringContaining('linnya schema add-tag 假设') });
    expect(layer.listTags()).toHaveLength(3);
    // 整体替换与清除状态。
    const cleared = await apply([{ op: 'update', id: 'c1', revision: element('c1').revision, tags: [], status: null }]);
    expect(cleared.exitCode, JSON.stringify(cleared.value)).toBe(0);
    expect(element('c1')).toMatchObject({ tags: [], status: null });
    // 标签合并后，卡片上的旧 ID 按合并目标显示与筛选；连线不能挂标签。
    layer.mergeTags(budget.id, evidence.id);
    expect((await run(['show', 'workspace:/标签.canvas', 'c2'])).value.elements[0]).toMatchObject({ tags: ['证据'] });
    expect(ids((await run(['find', 'workspace:/标签.canvas', '--tag', '证据'])).value)).toEqual(['c2']);
    await apply([{ op: 'connect', from: 'c1', to: 'c2' }]);
    expect((await apply([{ op: 'update', id: 'e1', revision: 1, status: '待查' }])).value.error).toMatchObject({ message: 'tags/status 只适用于卡片。' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('keeps cards added to a section inside it and tells the Agent to arrange sections when it grows over a neighbor', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { executeCanvasCliCommand, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-section-overlap-test-'));
  const id = runtime.create({ projectId, parentId: null, name: '分区重叠.canvas' });
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation: { async check() { throw new Error('not used'); }, async layout() { throw new Error('not used'); }, async dispose() {} } as never,
      measurement: { async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); }, async measure(request) { return { width: request.width, height: 120 }; } },
      rendering: { async render() { throw new Error('not used'); } } } };
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  let request = 0;
  const apply = async (operations: unknown[], dryRun = false) => {
    await writeFile(path.join(root, 'ops.json'), JSON.stringify(operations));
    const argv = ['apply', 'workspace:/分区重叠.canvas', '--ops-file', 'ops.json', '--request-id', `o${++request}`, ...(dryRun ? ['--dry-run'] : [])];
    const prepared = cli.prepare({ argv, invocationId: 'invocation', conversationRoot: root });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute(context);
    return { exitCode: result.exitCode, value: JSON.parse(result.stdout) };
  };
  const element = (cardId: string) => runtime.read(id).elements.find(item => item.id === cardId)! as import('@plugin/canvas/shared').CanvasCard;
  try {
    const created = await apply([{ op: 'add', type: 'section', title: '证据', ref: '$a' }, { op: 'add', text: '第一条', section: '$a' },
      { op: 'add', type: 'section', title: '行动', ref: '$b', near: '$a', side: 'bottom' }, { op: 'add', text: '下一步', section: '$b' }]);
    expect(created.exitCode, JSON.stringify(created.value)).toBe(0);
    expect(created.value.diagnostics).toEqual([]);
    const more = Array.from({ length: 8 }, (_, index) => ({ op: 'add', text: `证据${index}`, section: 'c1' }));
    const preview = await apply(more, true);
    const hint = { code: 'section_overlap', elementIds: ['c1', 'c3'], message: expect.stringContaining('arrange --scope c1,c3') };
    expect(preview.value.diagnostics).toEqual([hint]);
    const grown = await apply(more);
    expect(grown.exitCode, JSON.stringify(grown.value)).toBe(0);
    expect(grown.value.diagnostics).toEqual([hint]);
    // 新卡都留在“证据”区里：不为躲开下方分区跳到区外。
    const a = element('c1');
    for (const card of runtime.read(id).elements.filter(item => item.type === 'text' && item.parentId === 'c1') as import('@plugin/canvas/shared').CanvasCard[])
      expect(card.y + card.height <= a.y + a.height && card.y >= a.y + 48, card.id).toBe(true);
    // 已经重叠、这批没动分区的，不再重复提醒。
    expect((await apply([{ op: 'update', id: 'c2', revision: element('c2').revision, text: '第一条（改）' }])).value.diagnostics).toEqual([]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('arranges sections on one line with members following cross-section links, both as the last step of apply and through arrange', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const { executeCanvasCliCommand, createCanvasComputationRuntime, createCanvasPluginCli, formatCanvasCliInputError } = await import('@plugin/canvas/backend-test-support');
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-section-flow-test-'));
  const computation = createCanvasComputationRuntime({ workerPath: path.resolve('packages/plugins/canvas/dist/backend/canvas-computation-worker.cjs') });
  const id = runtime.create({ projectId, parentId: null, name: '流程.canvas' });
  const services: import('@plugin/canvas/backend-test-support').CanvasCliServices = { runtimeFor: () => runtime, referencesFor: () => runtime.references,
    capabilities: { computation, measurement: { async measureBatch(request) { return request.cards.map(card => ({ ref: card.ref, width: card.width, height: 120 })); }, async measure(request) { return { width: request.width, height: 120 }; } },
      rendering: { async render() { throw new Error('not used'); } } } };
  const context = cliContext(root);
  const cli = createCanvasPluginCli((command, execution, directory) => executeCanvasCliCommand(command, execution, directory, services), formatCanvasCliInputError);
  const run = async (argv: string[]) => {
    const prepared = cli.prepare({ argv, invocationId: 'invocation', conversationRoot: root });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute(context);
    return { exitCode: result.exitCode, value: JSON.parse(result.stdout) };
  };
  type Card = import('@plugin/canvas/shared').CanvasCard;
  const cards = () => runtime.read(id).elements.filter((element): element is Card => element.type !== 'edge');
  const sections = () => cards().flatMap(card => (card.type === 'section' ? [card] : [])).sort((a, b) => a.y - b.y || a.x - b.x);
  /** 一个区里的文字卡自上而下的正文。 */
  const column = (section: Card) => cards().filter(card => card.type === 'text' && card.parentId === section.id).sort((a, b) => a.y - b.y)
    .map(card => JSON.stringify(card.data).match(/"text":"([^"]+)"/)?.[1]);
  try {
    // 五个区各两张卡；每个区的第一张连到下一个区的第二张，卡片顺序与连线方向相反。
    const names = ['采集', '清洗', '分析', '结论', '跟进'];
    const batch: unknown[] = names.map((title, index) => ({ op: 'add', type: 'section', title, ref: `$s${index}` }));
    names.forEach((title, index) => { for (const [part, ref] of [['甲', 'a'], ['乙', 'b']]) batch.push({ op: 'add', text: `${title}${part}`, section: `$s${index}`, ref: `$${ref}${index}` }); });
    for (let index = 0; index < names.length - 1; index++) batch.push({ op: 'connect', from: `$a${index}`, to: `$b${index + 1}` }, { op: 'connect', from: `$b${index}`, to: `$a${index + 1}` });
    const refs = ['s', 'a', 'b'].flatMap(prefix => names.map((_, index) => `$${prefix}${index}`));
    await writeFile(path.join(root, 'flow.json'), JSON.stringify([...batch, { op: 'arrange', algorithm: 'layered', elementIds: refs, columns: 1, sectionsPerLine: 5, followSectionLinks: true }]));
    const created = await run(['apply', 'workspace:/流程.canvas', '--ops-file', 'flow.json', '--request-id', 'flow']);
    expect(created.exitCode, JSON.stringify(created.value)).toBe(0);
    expect(created.value).toMatchObject({ status: 'committed', computation: { origin: 'node-worker', algorithm: 'layered' } });
    // 五个区同一行，按创建顺序从左到右；区内上下次序每过一个区颠倒一次，连线两端始终同高低。
    expect(sections().map(section => section.data.title)).toEqual(names);
    expect(new Set(sections().map(section => section.y)).size).toBe(1);
    expect(sections().map(column)).toEqual([['采集甲', '采集乙'], ['清洗乙', '清洗甲'], ['分析甲', '分析乙'], ['结论乙', '结论甲'], ['跟进甲', '跟进乙']]);

    // 单独的 arrange：预演不写入；每行两个区时折成三行。
    const before = runtime.read(id);
    const wrap = ['arrange', 'workspace:/流程.canvas', '--algorithm', 'layered', '--columns', '1', '--sections-per-line', '2', '--follow-section-links'];
    const preview = await run([...wrap, '--request-id', 'wrap-preview', '--dry-run']);
    expect(preview.value).toMatchObject({ status: 'dry-run', computation: { algorithm: 'layered' } });
    expect(runtime.read(id)).toEqual(before);
    const wrapped = await run([...wrap, '--request-id', 'wrap']);
    expect(wrapped.exitCode, JSON.stringify(wrapped.value)).toBe(0);
    const lines = new Map<number, string[]>();
    for (const section of sections()) lines.set(section.y, [...(lines.get(section.y) ?? []), section.data.title]);
    expect([...lines.values()]).toEqual([['采集', '清洗'], ['分析', '结论'], ['跟进']]);
    // 越界的每行个数在解析时拒绝，画布不变。
    const sequence = runtime.read(id).sequence;
    const rejected = await run(['arrange', 'workspace:/流程.canvas', '--request-id', 'bad', '--sections-per-line', '0']);
    expect(rejected.exitCode).toBe(8);
    expect(runtime.read(id).sequence).toBe(sequence);
  } finally { await computation.dispose(); await rm(root, { recursive: true, force: true }); }
});
