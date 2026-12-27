import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import {
  MARKDOWN_REVISION_SETTINGS_GET_CHANNEL,
  MARKDOWN_REVISION_SETTINGS_SET_CHANNEL,
  WorkspaceEditFileResultSchema,
  WorkspaceWriteFileResultSchema,
  type MarkdownRevisionSettings,
} from '@app/schemas';
import { createSqliteActionLedger } from 'src/domains/action-ledger';
import { admitDocumentCitations, attachCitationRefAllocator, attachCitationSourceResolver } from 'src/domains/citation';
import { createCitationRefAllocatorFixture } from 'src/domains/citation/testkit/citationRefAllocatorFixture';
import {
  createMarkdownDocumentHistoryCapability,
  flattenMarkdownDocumentBlocks,
  MarkdownDocumentService,
} from 'src/domains/markdown';
import { collectMarkdownDocumentReferences } from 'src/domains/markdown/features/document-references';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { ToolContext } from 'src/tools/types';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';
import { WriteFileTool } from 'src/tools/workspace/write_file/WriteFileTool';
import { readConversationRunDocumentChanges } from '../../../application/run-document-changes';
import { createBackendRendererRequestRegistry } from '../../backend-renderer-requests';
import { registerMarkdownRevisionSettingsRequests } from '../../backend-renderer-requests/orchestration/registerMarkdownRevisionSettingsRequests';
import { createMarkdownRevisionSettings } from '../createMarkdownRevisionSettings';

const locator = 'workspace:/progress.md';
const conversationId = 'progress-conversation';
const runId = RunIdSchema.parse('progress-run');
const writer = new WriteFileTool();
const editor = new EditFileTool();
const publish = vi.fn();
let database: DatabaseService;
let store: MarkdownDocumentService;
let projectId: string;
let context: ToolContext;
let directory: string;
let settingsFile: string;
let registry: ReturnType<typeof createBackendRendererRequestRegistry>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'markdown-revisions-'));
  settingsFile = join(directory, 'config', 'markdown_revisions.json');
  const settings = createMarkdownRevisionSettings(settingsFile);
  registry = createBackendRendererRequestRegistry();
  registerMarkdownRevisionSettingsRequests(settings, registry);
  database = new DatabaseService(':memory:');
  database.initialize();
  const db = database.getDb();
  store = new MarkdownDocumentService(db);
  projectId = createProjectLifecycle(db).create({ name: '进展' });
  db.prepare('INSERT INTO conversations (conversation_id, project_id, created_at, last_event_at) VALUES (?, ?, 1, 1)')
    .run(conversationId, projectId);
  publish.mockClear();
  context = {
    databaseService: database, workspaceService: new WorkspaceService(db), workspaceProjectId: projectId,
    conversationId, runId, readMarkdownRevisionSettings: settings.read, workspaceMutationPublisher: { publish },
  };
  attachCitationRefAllocator(context, createCitationRefAllocatorFixture());
  attachCitationSourceResolver(context, {
    resolveSources: async refs => refs.includes('Abc234') ? [{
      sourceType: 'web', ref: 'Abc234', url: 'https://example.com/article', title: 'Article',
      authors: ['Alice', 'Bob'], containerTitle: 'Journal', snippet: 'Evidence',
    }] : [],
    resolveSourcesByUrl: async () => [],
  });
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function setMode(mode: MarkdownRevisionSettings['mode']) {
  return registry.invoke(MARKDOWN_REVISION_SETTINGS_SET_CHANNEL, [{ mode }]);
}
async function write(content: string) {
  return WorkspaceWriteFileResultSchema.parse(JSON.parse(await writer.run({ locator, content }, context))).data;
}
async function edit(oldText: string, newText: string) {
  return WorkspaceEditFileResultSchema.parse(JSON.parse(await editor.run({
    locator, old_string: oldText, new_string: newText,
  }, context))).data;
}
function body(documentId: string) {
  return flattenMarkdownDocumentBlocks(store.getDocument(documentId), { includeAnnotations: false }).map(block => block.text);
}
function entries() {
  return createSqliteActionLedger(database.getDb()).listDocumentChanges({ projectId, rootRunId: runId, limit: 10 }).changes;
}

it('同一运行在两种模式之间切换，设置本身不处理旧修订，下一次编辑原子接受旧增删改', async () => {
  expect(await registry.invoke(MARKDOWN_REVISION_SETTINGS_GET_CHANNEL, [])).toEqual({ mode: 'review' });
  const { documentId } = await write('开头\n\n第一版\n\n删掉\n\n结尾');
  await write('新增\n\n开头\n\n第二版\n\n结尾');
  const pending = store.getPendingRevisions(documentId);
  expect(pending.map(row => row.operation).sort()).toEqual(['delete', 'insert', 'update']);
  expect(body(documentId)).toContain('第一版');
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ mutationKind: 'pending' }));
  await setMode('auto_accept');
  expect(createMarkdownRevisionSettings(settingsFile).read()).toEqual({ mode: 'auto_accept' });
  expect(store.getPendingRevisions(documentId)).toEqual(pending);
  const previous = store.getLatestVersion(documentId);
  publish.mockClear();
  expect((await edit('结尾', '完成')).changed).toBe(true);
  expect(body(documentId)).toEqual(['新增', '开头', '第二版', '完成']);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  const latest = store.getLatestVersion(documentId);
  if (!previous || !latest) throw new Error('Missing version');
  expect(latest.version_number).toBe(previous.version_number + 1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ documentId, mutationKind: 'version', versionNumber: latest.version_number }));
  expect(entries()).toMatchObject([{ documentId, entryCount: 3 }]);
  expect(createSqliteActionLedger(database.getDb()).readVersionActors(documentId, [latest.id]).get(latest.id)?.actorKind).toBe('run');
  expect(readConversationRunDocumentChanges(database.getDb(), { conversation_id: conversationId, root_run_ids: [runId] })
    .documents).toMatchObject([{ document_id: documentId, pending_revision_count: 0 }]);
  await setMode('review');
  await edit('完成', '下一步');
  expect(body(documentId)).toContain('完成');
  expect(store.getPendingRevisions(documentId)).toMatchObject([{ source: 'ai', new_markdown: '下一步' }]);
});

it('开启后新建、覆盖、插入带批注的新段、局部删除和清空都落在正式版本，能从历史恢复', async () => {
  await setMode('auto_accept');
  const { documentId } = await write('原始记录');
  expect(body(documentId)).toEqual(['原始记录']);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  const original = store.getDocument(documentId);
  await write('进展\n\n已交付\n\n<!-- 下周复核 -->\n\n计划');
  expect(body(documentId)).toEqual(['进展', '已交付', '计划']);
  expect(store.getDocument(documentId).content[1].attrs?.annotations).toMatchObject([{ content: '下周复核' }]);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  const history = createMarkdownDocumentHistoryCapability(database.getDb(), store, vi.fn());
  const versions = await history.list({ context, documentId });
  expect(versions.map(row => row.order)).toEqual([2, 1]);
  await edit('计划', '');
  expect(body(documentId)).toEqual(['进展', '已交付']);
  expect(store.getDocument(documentId).content[1].attrs?.annotations).toMatchObject([{ content: '下周复核' }]);
  await write('');
  expect(body(documentId)).toEqual(['']);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  const [current] = await history.list({ context, documentId });
  await history.restore({ context, documentId, versionId: versions[1].versionId, expectedCurrentVersionId: current.versionId });
  expect(store.getDocument(documentId)).toEqual(original);
});

it('多级列表直接落库时保留层级与编号，连同更早待审的子项一起接受，改父项编号不动子项身份', async () => {
  const { documentId } = await write('9. 甲\n   - 原项');
  await write('9. 甲\n   - 原项\n     - 待审孙项');
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
  await setMode('auto_accept');
  const markdown = '10. 甲\n    - 原项\n      - 待审孙项\n11. 乙\n    1) 新子项';
  const childId = store.getDocument(documentId).content[1].attrs?.id;
  expect((await write(markdown)).changed).toBe(true);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  const saved = store.getDocument(documentId).content;
  expect(saved.map(root => root.content?.[0].attrs?.level)).toEqual([0, 1, 2, 0, 1]);
  expect(saved[1].attrs?.id).toBe(childId);
  expect(body(documentId).join('\n')).toBe(markdown);
  expect((await write(markdown)).changed).toBe(false);
});

it('文档引用、文献来源与正文一同落库，继续编辑保留指向和来源快照', async () => {
  const { documentId } = await write('开始');
  const targetId = new WorkspaceService(database.getDb()).createDocument(projectId, 'Target.md', null, 'document');
  await setMode('auto_accept');
  await write('参考 [Target.md](workspace:/Target.md)\n\n研究结论 [@Abc234]。');
  const original = store.getDocument(documentId);
  const references = collectMarkdownDocumentReferences(original);
  expect(references).toMatchObject([{ targetDocumentId: targetId }]);
  // 编辑会重建块内的引用节点。验证来源身份、摘录和书目信息，不要求沿用旧节点 ID。
  const source = {
    ref: 'Abc234', url: 'https://example.com/article', title: 'Article',
    authors: ['Alice', 'Bob'], containerTitle: 'Journal', excerpts: ['Evidence'],
  };
  expect(admitDocumentCitations(original).sources).toMatchObject([source]);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  await edit('研究结论', '更新后的结论');
  const updated = store.getDocument(documentId);
  expect(collectMarkdownDocumentReferences(updated)).toEqual(references);
  expect(admitDocumentCitations(updated).sources).toMatchObject([source]);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
});

it('仅接受原有 AI 提议算作一次修改，同文档的用户提议保持原样，重复写入不制造版本', async () => {
  const { documentId } = await write('初稿\n\n附录');
  await edit('初稿', '新稿');
  const blockId = store.getDocument(documentId).content[1].attrs?.id;
  if (typeof blockId !== 'string') throw new Error('Missing appendix block');
  const manual = store.setPendingRevision(documentId, blockId, '手动修订', 'user', { operation: 'update' });
  await setMode('auto_accept');
  publish.mockClear();
  expect((await write('新稿\n\n手动修订')).changed).toBe(true);
  expect(body(documentId)).toEqual(['新稿', '附录']);
  expect(store.getPendingRevisions(documentId)).toEqual([manual]);
  expect(readConversationRunDocumentChanges(database.getDb(), { conversation_id: conversationId, root_run_ids: [runId] })
    .documents).toMatchObject([{ document_id: documentId, pending_revision_count: 0 }]);
  const version = store.getLatestVersion(documentId);
  expect((await write('新稿\n\n手动修订')).changed).toBe(false);
  await expect(edit('手动修订', '覆盖')).rejects.toThrow();
  expect(store.getLatestVersion(documentId)).toEqual(version);
  expect(store.getPendingRevisions(documentId)).toEqual([manual]);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(entries()).toMatchObject([{ entryCount: 3 }]);
});

it('自动模式下改回原始正文只撤回旧提议，按一次写入记录，其他文档仍待审', async () => {
  const { documentId } = await write('原稿');
  await edit('原稿', '旧提议');
  const writeOther = (content: string) => writer.run({ locator: 'workspace:/other.md', content }, context);
  const other = WorkspaceWriteFileResultSchema.parse(JSON.parse(await writeOther('其他记录'))).data;
  await writeOther('其他提议');
  const pending = store.getPendingRevisions(other.documentId);
  expect(pending).toHaveLength(1);
  await setMode('auto_accept');
  publish.mockClear();
  expect((await edit('旧提议', '原稿')).changed).toBe(true);
  expect(body(documentId)).toEqual(['原稿']);
  expect(store.getPendingRevisions(documentId)).toEqual([]);
  expect(store.getLatestVersion(documentId)?.version_number).toBe(2);
  expect(store.getPendingRevisions(other.documentId)).toEqual(pending);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ documentId, mutationKind: 'version', versionNumber: 2 }));
});

it('账本写入失败时回滚正文、批注、历史与修订，不发布成功事件', async () => {
  const { documentId } = await write('原稿');
  await edit('原稿', '旧提议');
  await setMode('auto_accept');
  const version = store.getLatestVersion(documentId);
  const pending = store.getPendingRevisions(documentId);
  const actions = entries();
  database.getDb().exec(`CREATE TEMP TRIGGER reject_ledger AFTER INSERT ON action_ledger_entries
    BEGIN SELECT RAISE(ABORT, 'ledger failure'); END`);
  publish.mockClear();
  await expect(write('旧提议\n\n新段\n\n<!-- 新批注 -->')).rejects.toThrow('ledger failure');
  expect(store.getLatestVersion(documentId)).toEqual(version);
  expect(store.getPendingRevisions(documentId)).toEqual(pending);
  expect(entries()).toEqual(actions);
  expect(publish).not.toHaveBeenCalled();
});
