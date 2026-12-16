import Database from 'better-sqlite3';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { describe, expect, it } from 'vitest';
import { canvasPluginMigrations } from '../../../persistence/migrations';
import {
  initializeCanvasDocument,
  readCanvasSnapshot,
  type CanvasCommitActor,
} from '../../canvasCommit';
import { createCanvasHistoryRuntime } from '../../../orchestration/history/createCanvasHistoryRuntime';
import {
  createCanvasPlainTextDocument,
  type CanvasAgentCommitResult,
  type CanvasAgentExecutor,
} from '../../../../shared';

/**
 * 外部 Agent 经 `linnya tools call plugin_cli` 改画布：执行者由 Host 冻结在运行上交给画布。
 * 两个外部 Agent 可能进同一段 CLI 会话（用 `--conversation` 接着别人的会话），改动组必须仍能分清是谁改的、各自单独撤回，
 * 大范围删除在用户批准前不生效，批准后落回发起它的那一组。
 */
const CLAUDE: CanvasAgentExecutor = { entry: 'linnya_cli', name: 'Claude Code' };
const CODEX: CanvasAgentExecutor = { entry: 'linnya_cli', name: 'Codex' };
const SHARED_CONVERSATION = 'cli-conversation';

const addText = (text: string) => ({
  op: 'addText',
  content: createCanvasPlainTextDocument(text),
  width: 240,
  height: 120,
});

function fixture() {
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY)');
  for (const migration of canvasPluginMigrations) migration.up(adaptPluginMigrationDatabase(database));
  database.prepare('INSERT INTO workspace_nodes VALUES (?)').run('doc');
  initializeCanvasDocument(database, 'doc');
  let history = createCanvasHistoryRuntime({ database });
  let now = 0;
  const user: CanvasCommitActor = {
    source: { kind: 'user', conversationId: null, runId: null },
    viewId: 'view',
  };
  const agent = (executor: CanvasAgentExecutor | undefined, runId: string): CanvasCommitActor => ({
    source: { kind: 'agent', conversationId: SHARED_CONVERSATION, runId },
    viewId: `cli:${runId}`,
    ...(executor ? { executor } : {}),
  });
  return {
    database,
    userCommit(operations: unknown[]) {
      now += 1;
      return history.commit({
        request: { documentId: 'doc', requestId: `user-${now}`, operations },
        actor: user,
        now,
      });
    },
    apply(
      executor: CanvasAgentExecutor | undefined,
      runId: string,
      requestId: string,
      operations: unknown[]
    ): CanvasAgentCommitResult {
      now += 1;
      return history.commitAgent({
        request: { documentId: 'doc', requestId, operations },
        actor: agent(executor, runId),
        now,
      });
    },
    allow(result: CanvasAgentCommitResult) {
      if (result.kind !== 'pending') throw new Error('expected pending');
      now += 1;
      return history.resolveApproval(
        {
          documentId: 'doc',
          viewId: 'view',
          requestId: `allow-${now}`,
          pendingId: result.approval.id,
          decision: 'allow',
        },
        now
      );
    },
    withdraw(groupId: string) {
      now += 1;
      return history.withdraw(
        { documentId: 'doc', groupId, requestId: `withdraw-${now}`, viewId: 'view' },
        now
      );
    },
    groups: () => history.listGroups('doc', now + 10_000),
    texts: () =>
      readCanvasSnapshot(database, 'doc').elements.map(element =>
        element.type === 'text' ? JSON.stringify(element.data.content) : element.type
      ),
    restart() {
      history = createCanvasHistoryRuntime({ database });
    },
  };
}

describe('外部命令行改画布的改动组', () => {
  it('同一段会话里不同执行者各自成组，可单独撤回；重启后仍标得出执行者', () => {
    const f = fixture();
    f.apply(CLAUDE, 'run-claude', 'r1', [addText('Claude 的卡')]);
    f.apply(CODEX, 'run-codex', 'r1', [addText('Codex 的卡')]);
    f.apply(undefined, 'run-linnya', 'r1', [addText('Linnya Agent 的卡')]);

    // 同一个 request-id 在各执行者的身份下互不冲突：三次都真的写入了。
    expect(f.texts()).toHaveLength(3);
    const byExecutor = new Map(f.groups().map(group => [group.executor?.name ?? null, group]));
    expect([...byExecutor.keys()].sort()).toEqual(['Claude Code', 'Codex', null].sort());
    expect(byExecutor.get('Claude Code')).toMatchObject({
      conversationId: SHARED_CONVERSATION,
      executor: CLAUDE,
      added: ['c1'],
    });
    expect(byExecutor.get(null)).toMatchObject({ executor: null, added: ['c3'] });

    // 同一执行者重试同一 request-id 命中原回执，不会再加一张。
    f.apply(CLAUDE, 'run-claude-2', 'r1', [addText('Claude 的卡')]);
    expect(f.texts()).toHaveLength(3);

    f.restart();
    const claude = f.groups().find(group => group.executor?.name === 'Claude Code');
    if (!claude) throw new Error('missing Claude Code group');
    f.withdraw(claude.id);
    const remaining = f.texts().join('\n');
    expect(remaining).not.toContain('Claude 的卡');
    expect(remaining).toContain('Codex 的卡');
    expect(remaining).toContain('Linnya Agent 的卡');
    f.database.close();
  });

  it('外部执行者的大范围删除先等用户批准，批准后才生效并落回它自己的组', () => {
    const f = fixture();
    f.userCommit(Array.from({ length: 20 }, (_, index) => addText(`用户卡 ${index + 1}`)));
    const deleteAll = Array.from({ length: 20 }, (_, index) => ({
      op: 'delete',
      id: `c${index + 1}`,
      baseRevision: 1,
    }));

    const pending = f.apply(CLAUDE, 'run-claude', 'delete-all', deleteAll);
    expect(pending.kind).toBe('pending');
    expect(f.texts()).toHaveLength(20);
    const [waiting] = f.groups();
    expect(waiting).toMatchObject({
      executor: CLAUDE,
      pendingApproval: { requestId: 'delete-all' },
    });

    // 重试同一请求仍是同一个待确认批次，不会绕过批准。
    expect(f.apply(CLAUDE, 'run-claude', 'delete-all', deleteAll)).toEqual(pending);
    expect(f.allow(pending).kind).toBe('committed');
    expect(f.texts()).toHaveLength(0);
    const groups = f.groups();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ id: waiting?.id, executor: CLAUDE, pendingApproval: null });
    expect(groups[0]?.deleted).toHaveLength(20);
    f.database.close();
  });
});
