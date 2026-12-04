import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { saveWorkspaceNodeTextSnapshot } from 'src/features/workspace/infrastructure/sqlite/node-text-snapshot/nodeTextSnapshot.service';
import {
  ensureBuiltinBackendPluginsRegistered,
} from 'src/app-hosts/linnya/plugin-registry/builtin';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import {
  buildSystemByInodeFolderId,
  buildSystemInodeEntryFolderId,
  buildSystemInodeFileId,
  buildSystemProtocolFileId,
  buildSystemRootFolderId,
  buildSystemViewsFolderId,
} from '../functions/virtualNodeIds';
import {
  listWorkspaceVfsNodes,
  type WorkspaceVfsDatabase,
  type WorkspaceVfsStatement,
} from '../orchestration/listWorkspaceVfsNodes';
import { resolveWorkspaceVfsNode } from '../orchestration/resolveWorkspaceVfsNode';
import { readWorkspaceVfsNode } from '../orchestration/readWorkspaceVfsNode';
import { searchWorkspaceVfsNodes } from '../orchestration/searchWorkspaceVfsNodes';

function wrapSelectCounter(rawDb: WorkspaceVfsDatabase) {
  let selects = 0;
  const db: WorkspaceVfsDatabase = {
    prepare(sql: string): WorkspaceVfsStatement {
      const stmt = rawDb.prepare(sql);
      const isSelect = sql.trimStart().toUpperCase().startsWith('SELECT');
      return {
        all(...params: readonly unknown[]) {
          if (isSelect) selects += 1;
          return stmt.all(...params);
        },
        get(...params: readonly unknown[]) {
          if (isSelect) selects += 1;
          return stmt.get(...params);
        },
        run(...params: readonly unknown[]) {
          if (isSelect) selects += 1;
          return stmt.run(...params);
        },
      };
    },
  };
  return {
    db,
    reset() {
      selects = 0;
    },
    get count() {
      return selects;
    },
  };
}

describe('resolveWorkspaceVfsNode & VFS query scaling', () => {
  let database: DatabaseService;
  let projectA: string;
  let projectB: string;

  beforeEach(() => {
    ensureBuiltinBackendPluginsRegistered();
    if (!backendPluginRegistry.has('vfs-resolve-fixture')) {
      backendPluginRegistry.register({
        meta: {
          id: 'vfs-resolve-fixture',
          name: 'VFS Resolve Fixture',
          version: '1.0.0',
          description: 'Fixture plugin for VFS inode resolution tests',
          developer: 'Fixture',
          builtin: false,
          ownedFileTypes: [{
            nodeType: 'fixture_canvas',
            extension: '.fcanvas',
            label: 'Fixture Canvas',
          }],
        },
        documentTypeHooks: [{
          docType: 'fixture_canvas',
          displayName: 'Fixture Canvas',
          systemViews: [{ name: 'structure.md', viewKind: 'structure' }],
        }],
      });
    }
    setPluginRuntimeStateForTests({
      installedPluginIds: ['platform', 'vfs-resolve-fixture'],
      enabledPluginIds: ['platform', 'vfs-resolve-fixture'],
    });

    database = new DatabaseService(':memory:');
    database.initialize();
    const lifecycle = createProjectLifecycle(database.getDb());
    projectA = lifecycle.create({ name: 'Project A' });
    projectB = lifecycle.create({ name: 'Project B' });
  });

  afterEach(() => {
    clearPluginRuntimeStateForTests();
    database.close();
  });

  function insertNode(params: {
    id: string;
    projectId?: string;
    parentId?: string | null;
    type: string;
    name: string;
    deletedAt?: number | null;
    updatedAt?: number;
  }): void {
    database.getDb().prepare(`
      INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      params.id,
      params.projectId ?? projectA,
      params.parentId ?? null,
      params.type,
      params.name,
      params.updatedAt ?? 1,
      params.deletedAt ?? null,
    );
  }

  it('resolves known persistent inode and lists 500 sibling files in O(depth) SELECTs', async () => {
    insertNode({ id: 'dir-1', type: 'folder', name: 'docs' });
    const db = database.getDb();
    const insertStmt = db.prepare(`
      INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at)
      VALUES (?, ?, 'dir-1', 'fixture_text', ?, 1, 1)
    `);
    db.transaction(() => {
      for (let i = 1; i <= 500; i += 1) {
        insertStmt.run(`doc-${i}`, projectA, `file-${String(i).padStart(4, '0')}.txt`);
      }
    })();

    const counted = wrapSelectCounter(db);

    counted.reset();
    const first = await resolveWorkspaceVfsNode({ db: counted.db, projectId: projectA, inode: 'workspace:doc-1' });
    expect(first).toMatchObject({ ok: true, node: { id: 'doc-1', path: '/docs/file-0001.txt' } });
    expect(counted.count).toBe(2);

    counted.reset();
    const last = await resolveWorkspaceVfsNode({ db: counted.db, projectId: projectA, inode: 'workspace:doc-500' });
    expect(last).toMatchObject({ ok: true, node: { id: 'doc-500', path: '/docs/file-0500.txt' } });
    expect(counted.count).toBe(2);

    counted.reset();
    const bare = await resolveWorkspaceVfsNode({ db: counted.db, projectId: projectA, inode: 'doc-500' });
    expect(bare).toMatchObject({ ok: true, node: { id: 'doc-500', path: '/docs/file-0500.txt' } });
    expect(counted.count).toBe(2);

    counted.reset();
    const children = await listWorkspaceVfsNodes({ db: counted.db, projectId: projectA, parentId: 'dir-1' });
    expect(children).toHaveLength(500);
    expect(children[0]?.path).toBe('/docs/file-0001.txt');
    expect(children[499]?.path).toBe('/docs/file-0500.txt');
    expect(counted.count).toBe(2);
  });

  it('resolves existing persistent and virtual inodes even when project has 10,001 files', async () => {
    insertNode({ id: 'huge-dir', type: 'folder', name: 'archive' });
    const db = database.getDb();
    const insertStmt = db.prepare(`
      INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at)
      VALUES (?, ?, 'huge-dir', 'document', ?, 1, 1)
    `);
    db.transaction(() => {
      for (let i = 1; i <= 10001; i += 1) {
        insertStmt.run(`huge-${i}`, projectA, `n-${String(i).padStart(5, '0')}.md`);
      }
    })();

    const counted = wrapSelectCounter(db);
    counted.reset();
    const persisted = await resolveWorkspaceVfsNode({
      db: counted.db,
      projectId: projectA,
      inode: 'workspace:huge-10001',
    });
    expect(persisted).toMatchObject({
      ok: true,
      node: { id: 'huge-10001', inode: 'workspace:huge-10001', path: '/archive/n-10001.md' },
    });
    expect(counted.count).toBe(2);

    // 虚拟系统视图在超大规模项目下同样可直接按 ID 解析，不扫描 10,001 个用户文件。
    counted.reset();
    const systemFileId = buildSystemInodeFileId({
      projectId: projectA,
      workspaceNodeId: 'huge-10001',
      viewKind: 'document_content',
    });
    const virtualFile = await resolveWorkspaceVfsNode({
      db: counted.db,
      projectId: projectA,
      inode: systemFileId,
      includeSystemNodes: true,
    });
    expect(virtualFile).toMatchObject({
      ok: true,
      node: {
        id: systemFileId,
        type: 'system_file',
        is_virtual: true,
        path: '/.linnya/views/by-inode/workspace:huge-10001/content.md',
      },
    });
    expect(counted.count).toBe(1);
  });

  it('enforces project isolation, deleted ancestor invisibility, non-folder parent rejection, and cycle safety', async () => {
    insertNode({ id: 'other-doc', projectId: projectB, type: 'document', name: 'secret.md' });
    insertNode({ id: 'deleted-dir', type: 'folder', name: 'gone', deletedAt: 10 });
    insertNode({ id: 'child-of-deleted', parentId: 'deleted-dir', type: 'document', name: 'orphan.md' });
    insertNode({ id: 'nested-dir', parentId: 'deleted-dir', type: 'folder', name: 'sub' });
    insertNode({ id: 'grandchild-of-deleted', parentId: 'nested-dir', type: 'document', name: 'deep-orphan.md' });
    insertNode({ id: 'other-project-dir', projectId: projectB, type: 'folder', name: 'foreign' });
    insertNode({ id: 'cross-parent-doc', projectId: projectA, parentId: 'other-project-dir', type: 'document', name: 'cross.md' });
    insertNode({ id: 'plain-doc', type: 'document', name: 'parent.md' });
    insertNode({ id: 'child-of-file', parentId: 'plain-doc', type: 'document', name: 'invalid.md' });

    // 环路夹具：禁用外键检查插入自环/互环目录，确保点查安全返回未找到而非死循环。
    const db = database.getDb();
    insertNode({ id: 'cyc-a', type: 'folder', name: 'a' });
    insertNode({ id: 'cyc-b', parentId: 'cyc-a', type: 'folder', name: 'b' });
    db.prepare('UPDATE workspace_nodes SET parent_id = ? WHERE id = ?').run('cyc-b', 'cyc-a');
    insertNode({ id: 'cyc-doc', parentId: 'cyc-b', type: 'document', name: 'loop.md' });

    for (const inode of [
      'workspace:other-doc',
      'other-doc',
      'workspace:child-of-deleted',
      'workspace:grandchild-of-deleted',
      'workspace:cross-parent-doc',
      'workspace:child-of-file',
      'workspace:cyc-doc',
    ]) {
      const result = await resolveWorkspaceVfsNode({ db, projectId: projectA, inode });
      expect(result.ok, `inode ${inode} must not resolve`).toBe(false);
    }

    // 路径定位、重命名与移动后仍反映最新路径。
    insertNode({ id: 'live-dir', type: 'folder', name: 'notes' });
    insertNode({ id: 'live-doc', parentId: 'live-dir', type: 'document', name: 'v1.md' });
    expect(await resolveWorkspaceVfsNode({ db, projectId: projectA, path: '/notes/v1.md' }))
      .toMatchObject({ ok: true, node: { id: 'live-doc', path: '/notes/v1.md' } });

    db.prepare('UPDATE workspace_nodes SET name = ?, parent_id = NULL WHERE id = ?').run('v2.md', 'live-doc');
    expect(await resolveWorkspaceVfsNode({ db, projectId: projectA, inode: 'workspace:live-doc' }))
      .toMatchObject({ ok: true, node: { id: 'live-doc', path: '/v2.md' } });
  });

  it('respects includeSystemNodes for virtual inodes and disabled plugin snapshot projection', async () => {
    const db = database.getDb();
    insertNode({ id: 'canvas-1', type: 'fixture_canvas', name: 'board.fcanvas' });
    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: 'canvas-1',
      contentType: 'text/plain',
      text: 'persisted-disabled-snapshot',
      updatedAt: 1,
    });

    const systemIds = [
      buildSystemRootFolderId(projectA),
      buildSystemViewsFolderId(projectA),
      buildSystemProtocolFileId(projectA),
      buildSystemByInodeFolderId(projectA),
      buildSystemInodeEntryFolderId({ projectId: projectA, workspaceNodeId: 'canvas-1' }),
      buildSystemInodeFileId({ projectId: projectA, workspaceNodeId: 'canvas-1', viewKind: 'structure' }),
    ];

    for (const id of systemIds) {
      expect((await resolveWorkspaceVfsNode({ db, projectId: projectA, inode: id })).ok).toBe(false);
      expect((await resolveWorkspaceVfsNode({ db, projectId: projectA, inode: id, includeSystemNodes: true })).ok).toBe(true);
    }
    // 跨项目虚拟 inode 仍隔离。
    expect((await resolveWorkspaceVfsNode({
      db,
      projectId: projectB,
      inode: buildSystemInodeEntryFolderId({ projectId: projectA, workspaceNodeId: 'canvas-1' }),
      includeSystemNodes: true,
    })).ok).toBe(false);

    // 停用插件时，正文读取和目录 grep 均回落至持久文本快照。
    const disabledPolicy = {
      canReadContent: (nodeType: string | null | undefined) => nodeType !== 'fixture_canvas',
      buildDisabledMessage: (nodeType: string, action: string) => `disabled:${nodeType}:${action}`,
    };
    const read = await readWorkspaceVfsNode({
      db,
      projectId: projectA,
      inode: 'workspace:canvas-1',
      nodeTypeAccessPolicy: disabledPolicy,
    });
    expect(read).toMatchObject({ ok: true, text: 'persisted-disabled-snapshot' });

    const grep = await searchWorkspaceVfsNodes({
      db,
      projectId: projectA,
      pattern: 'persisted-disabled-snapshot',
      nodeTypeAccessPolicy: disabledPolicy,
    });
    expect(grep).toMatchObject({ ok: true, truncated: false, matches: [{ node: { id: 'canvas-1' }, line: 1 }] });
  });

  it('keeps warm and single-file-modified grep SELECT counts bounded on 500-file folders', async () => {
    insertNode({ id: 'grep-dir', type: 'folder', name: 'corpus' });
    const db = database.getDb();
    db.transaction(() => {
      for (let i = 1; i <= 500; i += 1) {
        const id = `g-${i}`;
        insertNode({ id, parentId: 'grep-dir', type: 'fixture_text', name: `c-${String(i).padStart(4, '0')}.txt` });
        saveWorkspaceNodeTextSnapshot({
          db,
          nodeId: id,
          contentType: 'text/plain',
          text: i === 500 ? 'FINAL_UNIQUE_MARKER' : `plain document ${i}`,
          updatedAt: 1,
        });
      }
    })();

    const counted = wrapSelectCounter(db);

    counted.reset();
    const cold = await searchWorkspaceVfsNodes({ db: counted.db, projectId: projectA, pattern: 'FINAL_UNIQUE_MARKER' });
    expect(cold).toMatchObject({ ok: true, truncated: false, matches: [{ node: { id: 'g-500' } }] });
    // 不再对 500 个文件逐一重复解析 inode（旧实现 252,505 次 SELECT，现在线性 ~508 次）。
    expect(counted.count).toBeLessThan(600);

    counted.reset();
    const warm = await searchWorkspaceVfsNodes({ db: counted.db, projectId: projectA, pattern: 'FINAL_UNIQUE_MARKER' });
    expect(warm).toMatchObject({ ok: true, truncated: false, matches: [{ node: { id: 'g-500' } }] });
    // 批量 freshness 查询，不再逐文件读 freshness（旧实现 1,005 次 SELECT，现在 <= 15 次）。
    expect(counted.count).toBeLessThanOrEqual(15);

    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: 'g-250',
      contentType: 'text/plain',
      text: 'UPDATED_SINGLE_MARKER',
      updatedAt: 2,
    });
    db.prepare('UPDATE workspace_nodes SET updated_at = 2 WHERE id = ?').run('g-250');

    counted.reset();
    const incr = await searchWorkspaceVfsNodes({ db: counted.db, projectId: projectA, pattern: 'UPDATED_SINGLE_MARKER' });
    expect(incr).toMatchObject({ ok: true, truncated: false, matches: [{ node: { id: 'g-250' } }] });
    expect(counted.count).toBeLessThanOrEqual(15);
  });
});
