import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { createProjectLifecycle } from 'src/domains/projects';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaPathNotAllowedError } from 'src/features/system/media/definitions/mediaErrors';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { BLOCK_HISTORY_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema';
import { IMAGE_BLOCK_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/image.schema';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { createWorkspaceVerifiedImageLoader } from 'src/features/workspace/assets/shared/verified-image';
import { createNodePhysicalFileReader } from '../../../adapters/file-read/createNodePhysicalFileReader';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceDocumentFileCreateProviderResolver } from '../../../adapters/document-file-create/createWorkspaceDocumentFileCreateProviderResolver';
import { createWorkspaceDocumentFileWriteProviderResolver } from '../../../adapters/document-file-write/createWorkspaceDocumentFileWriteProviderResolver';
import {
  PendingRevisionApplyService,
  collectMarkdownImages,
  readMarkdownVfsContent,
  createMarkdownReadDatabase,
} from 'src/domains/markdown';
import { projectMarkdownDocumentImages } from 'src/domains/markdown/features/document-read/functions/projectMarkdownDocumentImages';
import { createMarkdownDocumentStore } from '../createMarkdownDocumentStore';
import type { MarkdownImageSourceContext } from '../createMarkdownImageSourceResolver';
import { readDocumentImageAsset } from '../readDocumentImageAsset';
import { resolveMarkdownImageFiles } from '../resolveMarkdownImageFiles';

// 使用真实文件准入、managed ingress、SQLite、全文规划与修订服务覆盖所有权闭环。
describe('Markdown image lifecycle through Host providers', () => {
  let db: Database.Database;
  let root: string;
  let directory: string;
  let projectId: string;
  let workspace: WorkspaceService;
  let context: MarkdownImageSourceContext;
  let storeId: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-md-image-'));
    directory = path.join(root, 'conversation');
    await fs.mkdir(directory);
    db = new Database(path.join(root, 'workspace.sqlite'));
    db.pragma('foreign_keys = ON');
    for (const statement of [
      ...CORE_SCHEMAS, ...DOCUMENT_REFERENCE_SCHEMAS,
      ...ASSET_LEDGER_SCHEMAS,
      ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS,
      ...PENDING_REVISION_SCHEMAS,
      ...BLOCK_HISTORY_SCHEMAS,
      ...IMAGE_BLOCK_SCHEMAS,
    ])
      db.exec(statement);
    workspace = new WorkspaceService(db);
    projectId = createProjectLifecycle(db).create({ name: 'Image lifecycle' });
    storeId = randomUUID();
    context = {
      conversationId: 'conversation',
      physicalFileReader: createNodePhysicalFileReader(),
      managedImageIngress: createManagedImageIngress({
        appDataRoot: root,
        storeId,
        maxImageBytes: 1024 * 1024,
        maxImagePixels: 10000,
        ledger: createSqliteLocalImageAssetLedger({ db }),
      }),
      conversationWorkDirectoryAdmission: {
        async withAdmission(input, admitted) {
          if (input.conversationId !== 'conversation') throw new Error('Wrong conversation');
          return admitted({
            identity: deriveConversationWorkDirectoryIdentity('conversation'),
            absolutePath: directory,
            status: 'existing',
          });
        },
      },
    };
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
      .png()
      .toFile(path.join(directory, 'plot.png'));
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .webp()
      .toFile(path.join(directory, 'second.webp'));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  async function create(content: string) {
    const provider = createWorkspaceDocumentFileCreateProviderResolver({
      db,
      context,
      workspaceService: workspace,
    })('report.md');
    if (!provider) throw new Error('Missing Markdown provider');
    const result = await provider.create({
      projectId,
      parentPath: '/',
      name: 'report.md',
      content,
    });
    const documentId = result.documentId;
    const store = createMarkdownDocumentStore(db);
    const identity = {
      documentId,
      documentName: 'report.md',
      documentType: 'document',
      projectId,
      path: '/report.md',
      inode: `workspace:${documentId}`,
    };
    const writer = createWorkspaceDocumentFileWriteProviderResolver({ db, context })('document');
    if (!writer) throw new Error('Missing writer');
    const read = () =>
      readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId })!.text;
    const decide = (mode: 'accept' | 'reject', blockId?: string) =>
      new PendingRevisionApplyService(store).commitEditorRevision({
        documentId,
        expectedVersionNumber: store.getLatestVersion(documentId)!.version_number,
        expectedPending: store
          .getPendingRevisions(documentId)
          .map(({ id, revision }) => ({ id, revision })),
        baseline: store.getDocument(documentId),
        decision: { mode, ...(blockId ? { blockId } : {}) },
      });
    const owned = () =>
      db
        .prepare<[string], { asset_id: string }>(
          'SELECT asset_id FROM document_asset_links WHERE document_node_id = ?'
        )
        .all(documentId)
        .map(row => row.asset_id);
    return { store, identity, writer, read, decide, owned };
  }

  it('creates, copies, continues editing after source deletion, accepts and preserves assets reachable from history', async () => {
    const { store, identity, writer, read, decide, owned } = await create(
      '![原图](conversation:/plot.png)\n\n说明\n\n![副本](conversation:/plot.png)'
    );
    const images = collectMarkdownImages(store.getDocument(identity.documentId));
    expect(images).toHaveLength(2);
    expect(images[0].id).not.toBe(images[1].id);
    expect(images[0].assetId).toBe(images[1].assetId);
    expect(owned()).toEqual([images[0].assetId]);
    expect(read()).not.toContain(root);
    await fs.rm(path.join(directory, 'plot.png'));
    await writer.write({ identity, operation: 'write', content: read().replace('原图', '新题注') });
    expect(
      projectMarkdownDocumentImages(
        store.getDocument(identity.documentId),
        store.getPendingRevisions(identity.documentId)
      )[0].caption
    ).toBe('新题注');
    await decide('accept');
    expect(collectMarkdownImages(store.getDocument(identity.documentId))[0]).toMatchObject({
      id: images[0].id,
      caption: '新题注',
    });
    await writer.write({ identity, operation: 'write', content: '删除图片后的正文' });
    await decide('accept');
    expect(collectMarkdownImages(store.getDocument(identity.documentId))).toEqual([]);
    expect(owned()).toEqual([images[0].assetId]);
    const loader = createWorkspaceVerifiedImageLoader({
      db,
      storage: {
        appDataRoot: root,
        contentRoot: createManagedImageStoragePaths(root, storeId).contentRoot,
      },
      maxImagePixels: 10000,
    });
    const loaded = await readDocumentImageAsset({ db, loader, assetId: images[0].assetId! });
    expect(loaded.mediaType).toBe('image/png');
  });

  it('自动接受以前的图片提议和本次新图，删除后历史版本仍持有资产', async () => {
    const { store, identity, writer, read, owned } = await create('说明');
    const { documentId } = identity;
    await writer.write({ identity, operation: 'write', content: '说明\n\n![原图](conversation:/plot.png)' });
    const before = store.getLatestVersion(documentId);
    const direct = createWorkspaceDocumentFileWriteProviderResolver({
      db, context: { ...context, readMarkdownRevisionSettings: () => ({ mode: 'auto_accept' }) },
    })('document');
    if (!direct || !before) throw new Error('Missing Markdown writer or version');
    await direct.write({ identity, operation: 'write', content: `${read()}\n\n![新图](conversation:/second.webp)` });
    const images = collectMarkdownImages(store.getDocument(documentId));
    expect(images.map(image => image.caption)).toEqual(['原图', '新图']);
    expect(store.getLatestVersion(documentId)?.version_number).toBe(before.version_number + 1);
    expect(store.getPendingRevisions(documentId)).toEqual([]);
    expect(owned().sort()).toEqual(images.map(image => image.assetId).sort());
    await direct.write({ identity, operation: 'write', content: '说明' });
    expect(collectMarkdownImages(store.getDocument(documentId))).toEqual([]);
    expect(store.getPendingRevisions(documentId)).toEqual([]);
    expect(owned().sort()).toEqual(images.map(image => image.assetId).sort());
  });

  it('Markdown 图片地址按链接规则解码 %20、%23、%3F，字面 %20 文件名用 %2520 指代', async () => {
    const assets = path.join(directory, 'assets');
    await fs.mkdir(assets, { recursive: true });
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
      .png().toFile(path.join(assets, 'my chart.png'));
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'green' } })
      .webp().toFile(path.join(assets, 'literal%20name.webp'));
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .png().toFile(path.join(assets, 'C# why?.png'));

    const { store, identity, owned } = await create([
      '![空格](conversation:/assets/my%20chart.png)',
      '![字面](conversation:/assets/literal%2520name.webp)',
      '![特殊字符](<conversation:/assets/C%23%20why%3F.png>)',
    ].join('\n\n'));
    expect(owned()).toHaveLength(3);
    expect(collectMarkdownImages(store.getDocument(identity.documentId)).map(image => image.assetId))
      .toHaveLength(3);
  });

  it('非法 percent 编码按找不到处理，不泄露 URI 异常；percent 编码的越界路径不能逃出工作目录', async () => {
    await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
      .png().toFile(path.join(directory, 'assets', 'bad%zz.png'));
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .png().toFile(path.join(root, 'outside.png'));
    const { identity, writer, read, owned } = await create('原文');

    const invalidEncoding = await writer.write({
      identity,
      operation: 'write',
      content: '![坏编码](conversation:/assets/bad%zz.png)',
    }).catch((error: unknown) => error);
    expect(invalidEncoding).toMatchObject({ code: 'READ_FILE_NOT_FOUND' });
    expect(invalidEncoding instanceof Error ? invalidEncoding.message : String(invalidEncoding))
      .not.toMatch(/URI|malformed/iu);
    expect(read()).toBe('原文');
    expect(owned()).toEqual([]);

    for (const locator of [
      'conversation:/..%2Foutside.png',
      'conversation:/assets/..%2F..%2Foutside.png',
      'conversation:/%2e%2e/outside.png',
    ]) {
      await expect(writer.write({
        identity,
        operation: 'write',
        content: `越界 ![逃逸](${locator})`,
      })).rejects.toThrow();
      expect(read()).toBe('原文');
      expect(owned()).toEqual([]);
    }
  });

  it('复制给外部应用时，只把仍被文档持有、文件还在的受管图片换成本机路径', async () => {
    const { store, identity } = await create('![图](conversation:/plot.png)');
    const [image] = collectMarkdownImages(store.getDocument(identity.documentId));
    const assetSrc = (assetId: string) => `media://load/asset-image/${Buffer.from(assetId).toString('base64url')}`;
    const deps = { db, appDataRoot: root, contentRoot: createManagedImageStoragePaths(root, storeId).contentRoot };
    const sources = [assetSrc(image.assetId!), assetSrc('not-owned'), 'https://example.com/a.png', assetSrc(image.assetId!)];

    const { files } = await resolveMarkdownImageFiles({ sources }, deps);
    expect(files.map(file => file.src)).toEqual(sources.slice(0, 3));
    const filePath = files[0].path!;
    expect(filePath.startsWith(await fs.realpath(deps.contentRoot) + path.sep)).toBe(true);
    expect((await fs.readFile(filePath)).length).toBeGreaterThan(0);
    expect(files.slice(1).map(file => file.path)).toEqual([null, null]);

    // 文件被删后不再写出路径，由界面说明“找不到文件”。
    await fs.rm(filePath);
    expect((await resolveMarkdownImageFiles({ sources: [assetSrc(image.assetId!)] }, deps)).files[0].path).toBeNull();
  });

  async function prepareAssetCopy() {
    const { owned } = await create('![图](conversation:/plot.png)');
    const [assetId] = owned();
    const src = `media://load/asset-image/${Buffer.from(assetId).toString('base64url')}`;
    const { contentRoot } = createManagedImageStoragePaths(root, storeId);
    const copy = () => resolveMarkdownImageFiles({ sources: [src] }, { db, appDataRoot: root, contentRoot });
    return { assetId, src, copy, contentRoot };
  }

  it('复制资产先核对账本归属和内容目录，拒绝目录外的地址而不查询文件', async () => {
    const { assetId, src, copy } = await prepareAssetCopy();
    db.prepare('UPDATE assets SET local_path = ? WHERE id = ?').run('conversation/absent.png', assetId);
    const realpath = vi.spyOn(fs, 'realpath');
    const lstat = vi.spyOn(fs, 'lstat');
    await expect(copy()).rejects.toBeInstanceOf(MediaPathNotAllowedError);
    db.prepare('DELETE FROM document_asset_links WHERE asset_id = ?').run(assetId);
    await expect(copy()).resolves.toEqual({ files: [{ src, path: null }] });
    expect(realpath).not.toHaveBeenCalled();
    expect(lstat).not.toHaveBeenCalled();
  });

  it.each(['content', 'shard'])('复制资产拒绝 %s 目录越界链接，目标存在与缺失都不访问', async level => {
    const { contentRoot, copy } = await prepareAssetCopy();
    const file = (await copy()).files[0].path;
    if (!file) throw new Error('Missing managed image');
    const link = level === 'content' ? await fs.realpath(contentRoot) : path.dirname(file);
    const outside = path.join(await fs.realpath(root), 'other-store');
    await fs.rename(link, outside);
    await fs.symlink(outside, link, 'junction');
    const realpath = vi.spyOn(fs, 'realpath');
    const lstat = vi.spyOn(fs, 'lstat');
    await expect(copy()).rejects.toBeInstanceOf(MediaPathNotAllowedError);
    await fs.unlink(path.join(outside, path.relative(link, file)));
    await expect(copy()).rejects.toBeInstanceOf(MediaPathNotAllowedError);
    // realpath 只能接触可信根，逐段检查必须停在链接，不能先探测另一个 store。
    expect(new Set(realpath.mock.calls.map(([entry]) => entry))).toEqual(new Set([root]));
    expect(lstat.mock.calls.every(([entry]) => !String(entry).startsWith(outside))).toBe(true);
  });

  it('releases rejected Pending-only ownership and rolls back document links with failed receipt commit', async () => {
    const { store, identity, writer, read, decide, owned } = await create('正文');
    await writer.write({
      identity,
      operation: 'write',
      content: `${read()}\n\n![新增](conversation:/second.webp)`,
    });
    expect(owned()).toHaveLength(1);
    await decide('reject');
    expect(owned()).toEqual([]);
    const failing = createWorkspaceDocumentFileWriteProviderResolver({
      db,
      context,
      resultCommit: {
        prepare() {},
        commit() {
          throw new Error('receipt-failure');
        },
      },
    })('document');
    const before = read();
    await expect(
      failing!.write({
        identity,
        operation: 'write',
        content: `${before}\n\n![失败](conversation:/second.webp)`,
      })
    ).rejects.toThrow('receipt-failure');
    expect(read()).toBe(before);
    expect(store.getPendingRevisions(identity.documentId)).toEqual([]);
    expect(owned()).toEqual([]);
  });

  it('restores Pending from SQLite and retains a shared asset across independent accept/reject decisions', async () => {
    const { store, identity, writer, read, decide, owned } = await create('原文');
    await writer.write({
      identity,
      operation: 'write',
      content: `${read()}\n\n![一](conversation:/plot.png)\n\n![二](conversation:/plot.png)`,
    });
    const reopenedDb = new Database(path.join(root, 'workspace.sqlite'));
    try {
      const reopened = createMarkdownDocumentStore(reopenedDb);
      const projected = projectMarkdownDocumentImages(
        reopened.getDocument(identity.documentId),
        reopened.getPendingRevisions(identity.documentId)
      );
      expect(projected.map(image => image.caption)).toEqual(['一', '二']);
      expect(projected[0]).toMatchObject({ width: 8, height: 8 });
    } finally {
      reopenedDb.close();
    }
    const pendings = store.getPendingRevisions(identity.documentId);
    expect(pendings).toHaveLength(2);
    await decide('accept', pendings[0].target_block_id);
    await decide('reject', pendings[1].target_block_id);
    expect(collectMarkdownImages(store.getDocument(identity.documentId))).toHaveLength(1);
    expect(owned()).toHaveLength(1);
    const assetId = owned()[0];
    const loader = createWorkspaceVerifiedImageLoader({
      db,
      storage: {
        appDataRoot: root,
        contentRoot: createManagedImageStoragePaths(root, storeId).contentRoot,
      },
      maxImagePixels: 10000,
    });
    const asset = db
      .prepare<[string], { local_path: string }>('SELECT local_path FROM assets WHERE id = ?')
      .get(assetId)!;
    await fs.writeFile(path.join(root, ...asset.local_path.split('/')), 'corrupt bytes');
    await expect(readDocumentImageAsset({ db, loader, assetId })).rejects.toThrow();
    await expect(readDocumentImageAsset({ db, loader, assetId: 'unknown' })).rejects.toThrow(
      'asset_unavailable'
    );
  });

  it('rejects paths outside the conversation and rejects mixed/unknown images without partial document changes', async () => {
    const { identity, writer, read, owned } = await create('原文');
    await fs.symlink(path.join(root, 'outside.png'), path.join(directory, 'escape.png'));
    await fs.writeFile(
      path.join(directory, 'unsupported.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'
    );
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'green' } })
      .png()
      .toFile(path.join(root, 'outside.png'));
    for (const content of [
      '正文改变\n\n![逃逸](conversation:/escape.png)',
      '正文改变\n\n![未知](linnya-image://missing)',
      '正文 ![混排](conversation:/plot.png)',
      '![SVG](conversation:/unsupported.svg)',
    ]) {
      await expect(writer.write({ identity, operation: 'write', content })).rejects.toThrow();
      expect(read()).toBe('原文');
      expect(owned()).toEqual([]);
    }
  });
});
