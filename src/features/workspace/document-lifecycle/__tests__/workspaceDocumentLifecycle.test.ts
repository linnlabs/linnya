import Database from 'better-sqlite3';
import { createProjectLifecycle } from 'src/domains/projects';
import { describe, expect, it } from 'vitest';
import type { WorkspaceMutationEvent } from '@app/schemas';
import { DatabaseService } from '../../../../electron-main/services/database';
import { WorkspaceService } from '../../../../electron-main/services/workspace/workspace';
import { CORE_SCHEMAS } from '../../infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from '../../infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { IMAGE_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { MarkdownDocumentService } from 'src/domains/markdown';
import { createWorkspaceDocument } from '../orchestration/createWorkspaceDocument';
import { duplicateWorkspaceDocument } from '../orchestration/duplicateWorkspaceDocument';
import { createWorkspaceFolder } from '../orchestration/createWorkspaceFolder';
import { createWorkspaceDocumentLifecycleProviderResolver } from '../../../../app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import type { WorkspaceMutationPublisher } from '../../definitions/workspaceMutationPublisher';
import { WorkspaceNodeNameEmptyError, WorkspaceSiblingNameConflictError } from '../../definitions/workspaceErrors';
import { readWorkspaceVfsNode } from '../../vfs';

type SchemaSet = 'core' | 'markdown';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readNumberColumn(row: unknown, column: string): number {
  if (!isRecord(row)) {
    throw new Error(`Expected row object when reading ${column}`);
  }
  const value = Reflect.get(row, column);
  if (typeof value !== 'number') {
    throw new Error(`Expected numeric column ${column}`);
  }
  return value;
}

function createDb(schemaSet: SchemaSet): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const statements =
    schemaSet === 'core'
      ? [...CORE_SCHEMAS, ...ASSET_LEDGER_SCHEMAS]
      : [...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS, ...IMAGE_BLOCK_SCHEMAS, ...PENDING_REVISION_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS];

  for (const statement of statements) {
    db.exec(statement);
  }
  return db;
}

function createDatabaseService(db?: Database.Database): DatabaseService {
  if (!db) return new DatabaseService(':memory:');
  return {
    getDb: () => db,
  } as DatabaseService;
}

function createRecordingPublisher(events: WorkspaceMutationEvent[]): WorkspaceMutationPublisher {
  return {
    publish(event) {
      events.push(event);
    },
  };
}

function createLifecycleRuntime(
  db: Database.Database,
  mutationPublisher?: WorkspaceMutationPublisher,
) {
  const databaseService = createDatabaseService(db);
  const workspace = new WorkspaceService(db, { mutationPublisher });
  return {
    workspace,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({
      db,
      databaseService,
      workspaceService: workspace,
    }),
  };
}

async function flushMutationQueue(): Promise<void> {
  // 节点事件在事务结束后的下一任务读取最终状态；失败路径也必须在关闭连接前收口。
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createProject(db: Database.Database, name = '测试项目'): string {
  return createProjectLifecycle(db).create({ name });
}

function countActiveNodesByName(db: Database.Database, name: string): number {
  return readNumberColumn(
    db.prepare(`
      SELECT COUNT(*) AS count
      FROM workspace_nodes
      WHERE name = ? AND deleted_at IS NULL
    `).get(name),
    'count',
  );
}

function countActiveNodes(db: Database.Database): number {
  return readNumberColumn(
    db.prepare(`
      SELECT COUNT(*) AS count
      FROM workspace_nodes
      WHERE deleted_at IS NULL
    `).get(),
    'count',
  );
}

function countDocumentVersions(db: Database.Database, nodeId: string): number {
  return readNumberColumn(
    db.prepare(`
      SELECT COUNT(*) AS count
      FROM document_versions
      WHERE node_id = ?
    `).get(nodeId),
    'count',
  );
}

describe('workspace document lifecycle orchestration', () => {

  it('creates markdown document node and initial content in one use case', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);

      const result = await createWorkspaceDocument({
        ...createLifecycleRuntime(db),
        projectId,
        parentId: null,
        name: '文档',
        rawType: 'document',
      });

      expect(countActiveNodesByName(db, '文档')).toBe(1);
      expect(countDocumentVersions(db, result.documentId)).toBe(1);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('creates a markdown document from initial markdown, and with reject keeps the duplicate name out instead of renaming', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const runtime = createLifecycleRuntime(db);
      const created = await createWorkspaceDocument({
        ...runtime,
        projectId,
        parentId: null,
        name: '访谈结论',
        rawType: 'document',
        markdown: '# 访谈结论\n\nB 家报价最低，交期两周。',
        nameConflict: 'reject',
      });
      // 节点与首个正文版本同时存在，正文就是传入的 Markdown，不是默认空文档。
      expect(countDocumentVersions(db, created.documentId)).toBe(1);
      const body = JSON.stringify(new MarkdownDocumentService(db).getDocument(created.documentId));
      expect(body).toContain('B 家报价最低，交期两周。');

      // 同名再建：reject 不改名、不落任何节点；缺省的 rename 仍自动加序号（侧边栏新建不受影响）。
      await expect(createWorkspaceDocument({
        ...runtime,
        projectId,
        parentId: null,
        name: '访谈结论',
        markdown: '另一份',
        nameConflict: 'reject',
      })).rejects.toThrow(/sibling name already exists/);
      expect(countActiveNodesByName(db, '访谈结论')).toBe(1);
      const renamed = await createWorkspaceDocument({ ...runtime, projectId, parentId: null, name: '访谈结论' });
      expect(runtime.workspace.getNode(renamed.documentId)?.name).not.toBe('访谈结论');
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('正文的引用来源快照不合法时整次创建失败，不留下节点或缺引用的文档', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const runtime = createLifecycleRuntime(db);
      const before = countActiveNodes(db);
      await expect(createWorkspaceDocument({
        ...runtime, projectId, parentId: null, name: '回答', markdown: '水位 3 米 [@Abc234]',
        // 缺少原文片段，悬停卡片会没有内容。
        citationHydration: { Abc234: { title: '来源', sourceType: 'web', url: 'https://example.com/a' } },
      })).rejects.toThrow(/Abc234/);
      expect(countActiveNodes(db)).toBe(before);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('publishes one node.created event after markdown document transaction commits', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const events: WorkspaceMutationEvent[] = [];

      const result = await createWorkspaceDocument({
        ...createLifecycleRuntime(db, createRecordingPublisher(events)),
        projectId,
        parentId: null,
        name: '事务文档',
        rawType: 'document',
      });

      await flushMutationQueue();

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'workspace.node.created',
        projectId,
        nodeId: result.documentId,
        nodeType: 'document',
        parentId: null,
        name: '事务文档',
      });
      expect(countDocumentVersions(db, result.documentId)).toBe(1);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });


  it('rolls back markdown node creation when initial content insert fails', async () => {
    const db = createDb('core');
    try {
      const projectId = createProject(db);

      await expect(createWorkspaceDocument({
        ...createLifecycleRuntime(db),
        projectId,
        parentId: null,
        name: '半成品文档',
        rawType: 'document',
      })).rejects.toThrow();

      expect(countActiveNodesByName(db, '半成品文档')).toBe(0);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });


  it('duplicates markdown content atomically', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const source = await createWorkspaceDocument({
        ...createLifecycleRuntime(db),
        projectId,
        parentId: null,
        name: '源文档',
        rawType: 'document',
      });

      const result = await duplicateWorkspaceDocument({
        ...createLifecycleRuntime(db),
        nodeId: source.documentId,
      });

      expect(countActiveNodesByName(db, '源文档 副本')).toBe(1);
      expect(countDocumentVersions(db, result.nodeId)).toBe(1);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('rolls back duplicated markdown node when source content is missing', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const sourceNodeId = new WorkspaceService(db).createDocument(
        projectId,
        '只有节点没有内容',
        null,
        'document',
      );

      await expect(duplicateWorkspaceDocument({
        ...createLifecycleRuntime(db),
        nodeId: sourceNodeId,
      })).rejects.toThrow();

      expect(countActiveNodes(db)).toBe(1);
      expect(countActiveNodesByName(db, '只有节点没有内容 副本')).toBe(0);
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });


  it('keeps existing markdown content through duplicate', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const source = await createWorkspaceDocument({
        ...createLifecycleRuntime(db),
        projectId,
        parentId: null,
        name: '有内容的文档',
        rawType: 'document',
      });
      new MarkdownDocumentService(db).saveNewVersion(
        source.documentId,
        JSON.stringify({
          type: 'doc',
          content: [{
            type: 'rootBlock',
            attrs: { id: 'root-duplicate-source' },
            content: [{
              type: 'baseBlock',
              attrs: { id: 'block-duplicate-source' },
              content: [{ type: 'text', text: 'hello' }],
            }],
          }],
        }),
      );

      const result = await duplicateWorkspaceDocument({
        ...createLifecycleRuntime(db),
        nodeId: source.documentId,
      });

      const copied = new MarkdownDocumentService(db).getDocument(result.nodeId);
      expect(copied).toEqual({
        type: 'doc',
        content: [{
          type: 'rootBlock',
          attrs: expect.objectContaining({ id: 'root-duplicate-source' }),
          content: [{
            type: 'baseBlock',
            attrs: expect.objectContaining({ id: 'block-duplicate-source' }),
            content: [{ type: 'text', text: 'hello' }],
          }],
        }],
      });
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('连续新建文件夹时保留默认名也不会撞名，按序取下一个可用名', () => {
    const db = createDb('core');
    try {
      const projectId = createProject(db);
      const workspace = new WorkspaceService(db);
      const create = () => createWorkspaceFolder({ workspace, projectId, parentId: null, name: '未命名文件夹' });

      const first = create();
      const second = create();
      const third = create();

      expect(new Set([first.folderId, second.folderId, third.folderId]).size).toBe(3);
      expect([first, second, third].map(({ folderId }) => workspace.getNode(folderId)?.name)).toEqual([
        '未命名文件夹',
        '未命名文件夹 (1)',
        '未命名文件夹 (2)',
      ]);
    } finally {
      db.close();
    }
  });

  it('新建时名称里的路径分隔符换成“-”，写入、事件和按路径读取用同一个名称', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const events: WorkspaceMutationEvent[] = [];
      const runtime = createLifecycleRuntime(db, createRecordingPublisher(events));
      const { folderId } = createWorkspaceFolder({
        workspace: runtime.workspace, projectId, parentId: null, name: ' / 2027 调研/ ',
      });
      const create = (name: string) => createWorkspaceDocument({
        ...runtime, projectId, parentId: folderId, name, markdown: 'B 家报价最低。', nameConflict: 'reject',
      });
      const { documentId } = await create('A/B 对比');
      await flushMutationQueue();

      expect(events).toMatchObject([
        { type: 'workspace.node.created', nodeId: folderId, name: '2027 调研' },
        { type: 'workspace.node.created', nodeId: documentId, name: 'A-B 对比' },
      ]);
      const read = await readWorkspaceVfsNode({
        db, projectId, path: '/2027 调研/A-B 对比', conversationId: null, instanceId: 'default',
      });
      expect(read).toMatchObject({ ok: true, node: { inode: `workspace:${documentId}` } });
      expect(read).toHaveProperty('text', expect.stringContaining('B 家报价最低。'));

      // 重名按最终名称判断；全是分隔符等于没有名称，沿用该类型的默认名。
      await expect(create('A\\/B 对比')).rejects.toThrow(WorkspaceSiblingNameConflictError);
      const unnamed = await create(' / ');
      expect(runtime.workspace.getNode(unnamed.documentId)?.name).toBe('未命名文档');
      // “..”在路径里表示上级目录，同样不能当名称；只是以它开头的名称不受影响。
      const parentDirectory = await createWorkspaceDocument({ ...runtime, projectId, parentId: null, name: ' .. ' });
      expect(runtime.workspace.getNode(parentDirectory.documentId)?.name).toBe('未命名文档');
      const draft = await create('..草稿');
      expect(runtime.workspace.getNode(draft.documentId)?.name).toBe('..草稿');
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });

  it('改名用同一条规则；改名前已带分隔符的旧文档，改一次就能按路径读取', async () => {
    const db = createDb('markdown');
    try {
      const projectId = createProject(db);
      const events: WorkspaceMutationEvent[] = [];
      const runtime = createLifecycleRuntime(db, createRecordingPublisher(events));
      const { documentId } = await createWorkspaceDocument({ ...runtime, projectId, parentId: null, name: '季度' });
      // 旧版本写进库的名称不迁移，这里直接还原当时的数据。
      db.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run('1/2 季度', documentId);
      const readByPath = (path: string) => readWorkspaceVfsNode({
        db, projectId, path, conversationId: null, instanceId: 'default',
      });
      expect(await readByPath('/1/2 季度')).toMatchObject({ ok: false, error_code: 'ENOENT' });
      await flushMutationQueue();
      events.length = 0;

      runtime.workspace.renameNode(documentId, '1/2 季度');
      await flushMutationQueue();
      expect(await readByPath('/1-2 季度')).toMatchObject({ ok: true, node: { inode: `workspace:${documentId}` } });
      expect(events).toMatchObject([{ type: 'workspace.node.renamed', oldName: '1/2 季度', name: '1-2 季度' }]);

      for (const name of [' / ', '.', '..']) {
        expect(() => runtime.workspace.renameNode(documentId, name)).toThrow(WorkspaceNodeNameEmptyError);
      }
      expect(runtime.workspace.getNode(documentId)?.name).toBe('1-2 季度');
    } finally {
      await flushMutationQueue();
      db.close();
    }
  });
});
