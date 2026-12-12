import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { tsImport } from 'tsx/esm/api';
import { ProbeError, repoRoot } from '../definitions/probeContract.mjs';
import { instanceWorkspaceDb } from '../infrastructure/instanceStore.mjs';

const exec = promisify(execFile);
const host = new URL('../../../../../src/app-hosts/linnya/', import.meta.url);

export async function prepareOverviewFixture(session, projectId) {
  // 对话状态和看板只写工作副本。原始种子与删除筛选专项都要保持最初的文件集合和空筛选状态。
  if (!session.dataClone || realpathSync(session.workspaceDb) !== realpathSync(instanceWorkspaceDb(session.root))) {
    throw new ProbeError('FIXTURE_FAILED', '概览夹具只允许写入当前合成种子分叉');
  }
  const { createHostSemanticLayer } = await tsImport('./application/semantic-schema/index.ts', host.href);
  const { createSqliteSavedFilterStore } = await tsImport('./adapters/persistence/saved-filters/index.ts', host.href);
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
    })();
    const layer = createHostSemanticLayer(db);
    const stage = layer.defineProperty({ name: '进度', valueType: 'select', options: ['草稿', '完成'] });
    const tag = layer.defineTag({ name: '计划任务', fields: [{ propertyId: stage.id }] });
    const { id } = db.prepare("SELECT id FROM workspace_nodes WHERE project_id = ? AND name = '计划.md'").get(projectId);
    const ref = { kind: 'document', id };
    layer.tagObject({ projectId, ref, expectedRevision: 0 }, [tag.id]);
    layer.setValues({ projectId, ref, expectedRevision: 1 }, { 进度: '草稿' });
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
  await exec(process.execPath, ['--import', 'tsx', 'scripts/e2e/project-conversations/seedConversationFacts.ts',
    session.root, session.workspaceDb], { cwd: repoRoot, timeout: 30_000 });
}
