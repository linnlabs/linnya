import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { tsImport } from 'tsx/esm/api';
import { ProbeError, repoRoot } from '../definitions/probeContract.mjs';
import { instanceWorkspaceDb } from '../infrastructure/instanceStore.mjs';

const exec = promisify(execFile);
const host = new URL('../../../../../src/app-hosts/linnya/', import.meta.url);
const backend = new URL('../../../../../src/', import.meta.url);

export function requireSyntheticClone(session) {
  // 对话状态和看板只写工作副本。原始种子与删除筛选专项都要保持最初的文件集合和空筛选状态。
  if (!session.dataClone || realpathSync(session.workspaceDb) !== realpathSync(instanceWorkspaceDb(session.root))) {
    throw new ProbeError('FIXTURE_FAILED', '夹具只允许写入当前合成种子分叉');
  }
}

// 种子是开发探针的分离目录：受管图片字节与开发数据准入标记归 AppData，探索器只克隆 Workspace。
// 种子里有图片时须把这两项一并带进分叉，否则引用图片的文档在首次保存时报图片存储不可用。绝不复制 profile 或凭据。
export function copySeedAppData(clone) {
  requireSyntheticClone(clone);
  for (const name of ['.linnya-development-data.json', 'ConversationAttachments']) {
    cpSync(join(clone.dataClone.source, '..', '_dev_data', name), join(clone.root, '_dev_data', name), { recursive: true });
  }
}

export async function prepareConversationFixture(session, projectId, { permissionFixture = false, workFiles = true } = {}) {
  requireSyntheticClone(session);
  const db = new Database(session.workspaceDb, { fileMustExist: true });
  try {
    // 复用项目对话验收的两条事件流，详情页需要真实事实，不能仅写列表投影。
    const now = Date.now();
    db.transaction(() => {
      for (const [id, title] of [['query-a', '合成报价甲'], ['query-b', '合成报价乙']]) {
        db.prepare(`INSERT INTO conversations
          (conversation_id, project_id, title, created_at, last_event_at, user_message_count)
          VALUES (?, ?, ?, ?, ?, 1)`).run(id, projectId, title, now - 100, now);
        db.prepare(`INSERT INTO runs
          (id, conversation_id, kind, status, agent_spec_id, start_ts, updated_ts, metadata_json)
          VALUES (?, ?, 'agent', 'cancelled', 'default', ?, ?, ?)`)
          .run(`run-${id}`, id, now - 100, now, JSON.stringify({ lane: 'foreground' }));
      }
      db.prepare(`INSERT INTO action_ledger_entries
        (recorded_at, project_id, document_id, document_type, action, granularity, actor_kind, conversation_id, run_id, root_run_id, agent_id)
        SELECT ?, project_id, id, type, 'create', 'coarse', 'run', 'query-a', 'run-query-a', 'run-query-a', 'default'
        FROM workspace_nodes WHERE project_id = ? AND name = '计划.md'`).run(now, projectId);
      if (permissionFixture) db.prepare(`INSERT INTO conversation_command_permissions
        (conversation_id, permission_level, revision) VALUES ('query-a', 'standard', 1)`).run();
    })();
  } finally {
    db.close();
  }
  await exec(process.execPath, ['--import', 'tsx', 'scripts/e2e/project-conversations/seedConversationFacts.ts',
    session.root, session.workspaceDb], { cwd: repoRoot, timeout: 30_000 });
  if (workFiles) await prepareConversationWorkFiles(session);
}

export async function prepareConversationWorkFiles(session) {
  requireSyntheticClone(session);
  const { createLocalConversationDirectoryPort } = await tsImport('./infra/adapters/conversation-files/local-directory/index.ts', backend.href);
  const { deriveConversationWorkDirectoryIdentity } = await tsImport('./domains/conversation-files/features/work-directory/index.ts', backend.href);
  // 目录适配器自己追加 ConversationWorkDirectories，和 Host 使用同一个应用数据根。
  const storageRoot = join(session.root, '_dev_data');
  mkdirSync(storageRoot, { recursive: true });
  const directories = createLocalConversationDirectoryPort({ storageRoot });
  const identity = deriveConversationWorkDirectoryIdentity('query-a');
  await directories.ensureDirectory(identity);
  writeFileSync(join(directories.resolvePath(identity), '合成报价.txt'), '合成对话只用于验证工作文件的占用和清理入口。\n');
}

export async function prepareOverviewFixture(session, projectId) {
  await prepareConversationFixture(session, projectId);
  const { createHostSemanticLayer } = await tsImport('./application/semantic-schema/index.ts', host.href);
  const { createSqliteSavedFilterStore } = await tsImport('./adapters/persistence/saved-filters/index.ts', host.href);
  const db = new Database(session.workspaceDb, { fileMustExist: true });
  try {
    const layer = createHostSemanticLayer(db);
    const stage = layer.defineProperty({ name: '进度', valueType: 'select', options: ['草稿', '完成'] });
    const tag = layer.defineTag({ name: '计划任务', fields: [{ propertyId: stage.id }] });
    const rows = db.prepare("SELECT id, name FROM workspace_nodes WHERE project_id = ? AND name IN ('计划.md','行业报告.md')").all(projectId);
    for (const { id, name } of rows) {
      const ref = { kind: 'document', id };
      layer.tagObject({ projectId, ref, expectedRevision: 0 }, [tag.id]);
      layer.setValues({ projectId, ref, expectedRevision: 1 }, { 进度: name === '计划.md' ? '草稿' : '完成' });
    }
    const filters = createSqliteSavedFilterStore(db);
    for (const pinned of [true, false]) {
      filters.create({
        projectId, pinned, name: pinned ? '合成任务' : '合成建议', origin: pinned ? 'user' : 'agent',
        conversationId: pinned ? null : 'query-a',
        definition: {
          version: 1, node_type: null, modified: 'any', location: null, tags: [tag.id], sort: null,
          where: pinned ? [] : [{ field: stage.id, op: 'eq', value: stage.options[0].id }],
          layout: { kind: pinned ? 'table' : 'board', group_by: pinned ? null : stage.id },
        },
      });
    }
  } finally {
    db.close();
  }
}
