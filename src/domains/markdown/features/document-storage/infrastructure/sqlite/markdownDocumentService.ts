import { createWorkspaceWriteTransaction } from '../../../../../../infra/sqlite/workspaceWriteTransaction';
import { getMarkdownDocumentReferences, assertMarkdownDocumentReferenceIdentities, collectMarkdownDocumentReferences, pendingDocumentReferenceBindings, hydratePendingDocumentReferences, prepareRemainingReferenceRevision } from '../../../document-references';
/**
 * @file markdownDocumentService.ts
 * @description MarkdownDocumentService - Markdown 文档类型的专职服务。
 * 
 * 职责：
 * 此服务专门处理 `type='tiptap_document'` 节点的所有内部逻辑：
 * - 文档版本的获取和保存
 * - 复杂块（AudioBlock, CodeBlock 等）的 CRUD 操作
 * 
 * 它不关心工作区节点树的管理，那是 WorkspaceService 的职责。
 */

import { setImmediate as nextTurn } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { assertMarkdownImagesMaterialized, collectImageAssetIds, getMarkdownImageOwnership } from '../../../image-content';
import { generateEditorBlockId } from 'src/shared/utils/idUtils';
import {
  AudioBlockService,
  CodeBlockService,
  getCurrentRootBlockIdSetFromDoc,
  ImageBlockProjectionService,
  ImageBlockService,
  LatexBlockService,
  TableBlockService,
} from '../../../block-content';
import {
  PendingRevisionsService,
  type PendingRevision,
  type PendingRevisionMetadata,
  type PendingRevisionSource,
} from '../../../pending-revisions/persistence';
import { normalizeToolPendingIntent } from '../../../pending-revisions/functions/normalizeToolPendingIntent';
import {
  insertPendingRootBlock,
  removePendingRootBlock,
} from '../../../pending-revisions/functions/pendingRootBlockMutations';
import { MarkdownOrphanBlockDataCleaner } from './markdownOrphanBlockDataCleaner';
import { MarkdownDocumentVersionRepository } from './markdownDocumentVersionRepository';
import type { MarkdownDocumentVersion } from '../../definitions/documentVersion';
import type {
  MarkdownToolPendingBatchOperation,
  MarkdownToolPendingBatchOutcome,
} from '../../../document-write/definitions/markdownDocumentWrite';
import { countDocumentTextUnits } from '@linnya/markdown-document-core/document-text-units';
import { parseMarkdownDocJson, type MarkdownDocJson } from '../../../normalization/runtime';
import { MarkdownDocumentNotFoundError } from '../../definitions/markdownDocumentNotFoundError';
import { ROOTS_PER_TURN, readStoredEditorContent, readStoredMarkdownContent, rememberSavedEditorContent } from './readStoredMarkdownContent';
import type { MarkdownRootEdit } from '@app/schemas';
import { openDocumentCommentTable } from 'src/domains/comments';
import { carryCurrentAnnotations } from '../../../document-comments/functions/carryCurrentAnnotations';
import { settleMarkdownComments } from '../../../document-comments/orchestration/settleMarkdownComments';
import {
  prepareDocumentVersion, prepareEditorRootEdit, serializeVersion,
} from '../../functions/prepareDocumentVersion';

export class MarkdownDocumentService {
  private db: Database.Database;
  private readonly versionRepository: MarkdownDocumentVersionRepository;

  // 块服务
  public audioBlock: AudioBlockService;
  public codeBlock: CodeBlockService;
  public latexBlock: LatexBlockService;
  public tableBlock: TableBlockService;
  public imageBlock: ImageBlockService;
  private imageBlockProjection: ImageBlockProjectionService;

  // Pending Revisions 服务（AI 修订意图）
  private pendingRevisionsService: PendingRevisionsService;

  constructor(db: Database.Database) {
    this.db = db;
    this.versionRepository = new MarkdownDocumentVersionRepository(db);

    // 初始化块服务
    this.audioBlock = new AudioBlockService(db);
    this.codeBlock = new CodeBlockService(db);
    this.latexBlock = new LatexBlockService(db);
    this.tableBlock = new TableBlockService(db);
    this.imageBlock = new ImageBlockService(db);
    this.imageBlockProjection = new ImageBlockProjectionService(db);

    // 初始化 Pending Revisions 服务
    this.pendingRevisionsService = new PendingRevisionsService(db);
  }

  /**
   * 在同一个 SQLite 事务中执行一组 Markdown 文档写操作。
   *
   * 说明：
   * - 文件工具的多块展开（例如 `update + insert...`）需要原子提交；
   * - 调用方应先在事务外完成所有异步准备工作（如 citation hydration），
   *   再把纯同步的落库阶段包进这里。
   */
  runInTransaction<T>(fn: () => T): T {
    if (this.db.inTransaction) {
      return fn();
    }
    const tx = createWorkspaceWriteTransaction(this.db, fn);
    return tx();
  }

  /**
   * 文档内容版本是 workspace 文件的真实内容修改来源。
   *
   * 为什么放在 service 内部：
   * - 所有 Markdown 正文写入最终都会经过 saveNewVersion；
   * - grep / 文件树 / 最近修改时间都依赖 workspace_nodes.updated_at 判断文件是否变化；
   * - 如果只更新 document_versions，会让路径层误以为文件没有变。
   */
  private touchWorkspaceNodeUpdatedAt(nodeId: string, updatedAt: number): void {
    const result = this.db.prepare(`
      UPDATE workspace_nodes
      SET updated_at = ?
      WHERE id = ? AND deleted_at IS NULL
    `).run(updatedAt, nodeId);

    if (result.changes === 0) {
      console.warn(`[MarkdownDocumentService] workspace node not found when touching updated_at: nodeId=${nodeId}`);
    }
  }

  /**
   * 获取文档的最新版本
   */
  getLatestVersion(nodeId: string): MarkdownDocumentVersion | null {
    return this.versionRepository.getLatest(nodeId);
  }

  /**
   * 获取文档的特定版本
   */
  getVersion(nodeId: string, versionNumber: number): MarkdownDocumentVersion | null {
    return this.versionRepository.get(nodeId, versionNumber);
  }

  getVersionById(nodeId: string, versionId: string): MarkdownDocumentVersion | null {
    return this.versionRepository.getById(nodeId, versionId);
  }

  /** 显式恢复要留下来源，即使中间改动已被手动改回，也不能按自动保存去重。只恢复正文，评论保留现在的。 */
  restoreDocumentVersion(source: MarkdownDocumentVersion): MarkdownDocumentVersion {
    return this.runInTransaction(() => {
      const saved = this.updateDocument(source.node_id, carryCurrentAnnotations(
        parseMarkdownDocJson(JSON.parse(source.content_json)), this.getDocument(source.node_id),
      ));
      this.versionRepository.recordRestoration(saved.id, source);
      return saved;
    });
  }

  /** 所有正文写入都经过这里，评论跟着段落去留只在这一处处理，见评论 README。 */
  private settleComments(nodeId: string, prepared: ReturnType<typeof prepareDocumentVersion>) {
    const previousJson = this.versionRepository.readLatestAnnotatedJson(nodeId);
    const documentContent = settleMarkdownComments({
      previous: previousJson === null ? null : parseMarkdownDocJson(JSON.parse(previousJson)),
      next: prepared.documentContent,
      table: openDocumentCommentTable(this.db, nodeId),
      readPendingMarkdown: blockId => this.getPendingRevisionForBlock(nodeId, blockId)?.new_markdown ?? null,
    });
    // 取回评论只改根块上的批注，字数与块身份沿用准备阶段的结论。
    return documentContent === prepared.documentContent ? prepared : serializeVersion(documentContent, prepared.charCount);
  }

  private saveNewVersionInternal(
    nodeId: string,
    prepared: ReturnType<typeof prepareDocumentVersion>,
    authorId: string | null = null,
    options?: { readonly deferReconcile?: boolean },
  ): {
    readonly saved: MarkdownDocumentVersion;
    readonly documentContent: MarkdownDocJson;
    readonly retainedReferences: readonly import('@app/schemas').DocumentReferenceInput[];
    readonly hasIncomingImageAssets: boolean;
  } {
    return this.runInTransaction(() => {
      const { documentContent, normalizedContentJson } = this.settleComments(nodeId, prepared);
      assertMarkdownImagesMaterialized(documentContent);
      // 正文刚由 JSON.stringify 生成，没有 assetId 键就无需遍历所有属性。
      // 只用这个条件排除，有命中时仍以图片快照的正式字段规则为准。
      const hasIncomingImageAssets = normalizedContentJson.includes('"assetId"') && collectImageAssetIds(documentContent).length > 0;
      if (hasIncomingImageAssets && !getMarkdownImageOwnership(this.db)) {
        throw new Error('Markdown image ownership port is not bound to this database.');
      }
      const incomingReferences = assertMarkdownDocumentReferenceIdentities(documentContent);
      if (incomingReferences.length && !getMarkdownDocumentReferences(this.db)) throw new Error('Markdown document reference port is not bound to this database.');
      const retainedReferences = this.readRetainedDocumentReferences(nodeId, incomingReferences);
      const now = Date.now();
      const saved = this.versionRepository.save({
        nodeId,
        contentJson: normalizedContentJson,
        charCount: prepared.charCount ?? countDocumentTextUnits(documentContent),
        authorId,
        createdAt: now,
      });
      this.touchWorkspaceNodeUpdatedAt(nodeId, now);
      if (!options?.deferReconcile) {
        this.reconcileDocumentReferences(nodeId, retainedReferences, documentContent);
        this.reconcileImageOwnership(nodeId, hasIncomingImageAssets);
      }
      return { saved, documentContent, retainedReferences, hasIncomingImageAssets };
    });
  }

  /**
   * 保存文档的新版本
   *
   * content_json 是 Markdown 文档的持久化真相，进入版本表前必须经过完整 schema
   * 校验和规范化；这样 Renderer、VFS 和后端工具看到的是同一份正式结构。
   */
  saveNewVersion(nodeId: string, contentJson: string, authorId: string | null = null): MarkdownDocumentVersion {
    return this.saveNewVersionInternal(nodeId, prepareDocumentVersion(contentJson), authorId).saved;
  }

  // ========== 复杂块管理 ==========
  // 所有块的具体操作都委托给相应的块服务
  // 例如：this.audioBlock.createAudioBlock(), this.codeBlock.getCodeBlock() 等

  /**
   * 创建新文档
   */
  createDocument(documentNodeId: string, content: unknown): string {
    return this.runInTransaction(() => {
      const { saved, documentContent } = this.saveNewVersionInternal(documentNodeId, prepareDocumentVersion(content));
      this.imageBlockProjection.syncDocumentProjection(documentNodeId, documentContent);
      return saved.id;
    });
  }

  /**
   * 获取文档内容（返回最新版本）
   */
  getDocument(documentNodeId: string): MarkdownDocJson {
    const version = this.getLatestVersion(documentNodeId);
    if (!version) {
      throw new MarkdownDocumentNotFoundError(documentNodeId);
    }
    return readStoredMarkdownContent(version).content;
  }

  private readEditorRows(documentId: string) {
    // 跨连接的写入也不能夹在正文与待审清单之间。拿到原始行后先结束读事务，再做耗时的正文解析。
    return this.db.transaction(() => {
      const version = this.getLatestVersion(documentId);
      if (!version) throw new MarkdownDocumentNotFoundError(documentId);
      return { version, pendings: this.getPendingRevisions(documentId) };
    }).deferred();
  }

  getEditorSnapshot(documentId: string) {
    const { version, pendings } = this.readEditorRows(documentId);
    return { content: readStoredMarkdownContent(version, this.db).content, versionNumber: version.version_number, pendings };
  }

  async openEditorSnapshot(documentId: string) {
    const { version, pendings } = this.readEditorRows(documentId);
    return { content: await readStoredEditorContent(version, this.db), versionNumber: version.version_number, pendings };
  }

  /**
   * 更新文档内容（创建新版本）
   *
   * 设计约束：
   * - 每次保存新版本后，立即触发一次“幽灵块数据”清理，
   *   确保前端删除 / 撤回导致的块删除不会遗留挂在旧 blockId 上的卫星数据。
   * - 这样可以把不变量收敛到后端：只要某个 blockId 不再出现在最新 content_json 中，
   *   所有挂在它上的 pending / block_versions 都会被同步移除。
   */
  private updateDocumentInternal(
    documentNodeId: string,
    content: ReturnType<typeof prepareDocumentVersion>,
    options?: { readonly deferReconcile?: boolean },
  ): {
    readonly version: MarkdownDocumentVersion;
    readonly documentContent: MarkdownDocJson;
    readonly retainedReferences: readonly import('@app/schemas').DocumentReferenceInput[];
    readonly hasIncomingImageAssets: boolean;
  } {
    return this.runInTransaction(() => {
      const { saved, documentContent, retainedReferences, hasIncomingImageAssets } =
        this.saveNewVersionInternal(documentNodeId, content, null, { deferReconcile: true });

      const projectionResult = this.imageBlockProjection.syncDocumentProjection(
        documentNodeId,
        documentContent,
      );
      if (projectionResult.upserted > 0 || projectionResult.removed > 0) {
        console.log(
          `[MarkdownDocumentService] updateDocument: 同步图片投影 documentId=${documentNodeId}, ` +
            `upserted=${projectionResult.upserted}, removed=${projectionResult.removed}`
        );
      }

      // 在新版本落库后，立刻清理该文档下的幽灵块数据。
      // 这里必须和版本写入、图片投影处在同一事务里，否则会出现正文已保存但索引/卫星表未同步的半写状态。
      const cleaner = new MarkdownOrphanBlockDataCleaner(this.db, this);
      const result = cleaner.cleanupDocumentOrphans(documentNodeId, {
        preloadedDoc: documentContent,
        clearPending: (docId, blockId) => this.pendingRevisionsService.clearPendingRevision(docId, blockId),
      });

      if (result.removedPending > 0 || result.removedBlockVersions > 0) {
        console.log(
          `[MarkdownDocumentService] updateDocument: 在保存文档 ${documentNodeId} 时清理了 ` +
            `pending=${result.removedPending}, blockVersions=${result.removedBlockVersions}`
        );
      }

      if (!options?.deferReconcile) {
        this.reconcileDocumentReferences(documentNodeId, retainedReferences, documentContent);
        this.reconcileImageOwnership(documentNodeId, hasIncomingImageAssets);
      }

      return { version: saved, documentContent, retainedReferences, hasIncomingImageAssets };
    });
  }

  updateDocument(documentNodeId: string, content: unknown): MarkdownDocumentVersion {
    return this.updateDocumentInternal(documentNodeId, prepareDocumentVersion(content)).version;
  }

  /** 编辑器自动保存按完整正文比较；审阅决定和显式恢复另有事务语义。 */
  saveEditorDocument(documentId: string, content: unknown) {
    return this.runInTransaction(() => {
      const previous = this.getLatestVersion(documentId);
      if (!previous) {
        const activeNode = this.db
          .prepare<[string], { found: number }>('SELECT 1 AS found FROM workspace_nodes WHERE id = ? AND deleted_at IS NULL')
          .get(documentId);
        if (!activeNode) throw new MarkdownDocumentNotFoundError(documentId);
      }
      return this.persistEditorVersion(documentId, previous, prepareDocumentVersion(content));
    });
  }

  /** 在读写事务之间完成解析和计数，只有该次准备产生的正文才可用于提交。 */
  async saveEditorRootEdit(
    edit: MarkdownRootEdit,
    beforeCommit: (content: MarkdownDocJson, version: MarkdownDocumentVersion, changedFrom?: number) => void,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const { documentId, expectedVersionNumber } = edit;
    const { version, pendings } = this.readEditorRows(documentId);
    if (version.version_number !== expectedVersionNumber || pendings.length) return null;
    const { content, charCount } = readStoredMarkdownContent(version, this.db);
    // 单次 setImmediate 可能仍在处理该 IPC 的同一轮执行。拆开解析、准备和写入，
    // 让已经到达的其他请求有机会在长文写锁之前完成。
    const large = content.content.length > ROOTS_PER_TURN;
    if (large) {
      await nextTurn();
      signal?.throwIfAborted();
    }
    const prepared = prepareEditorRootEdit(content, edit, charCount);
    if (!prepared) return null;
    if (large) {
      await nextTurn();
      signal?.throwIfAborted();
    }

    // 不能只对照待替换块，否则会覆盖同版本下其他块的变化。
    return this.runInTransaction(() => {
      const latest = this.getLatestVersion(documentId);
      if (latest?.id !== version.id || latest.version_number !== version.version_number
        || latest.content_json !== version.content_json || this.getPendingRevisions(documentId).length) return null;
      const saved = this.persistEditorVersion(documentId, latest, prepared);
      beforeCommit(saved.documentContent, saved.version, saved.changed ? latest.version_number : undefined);
      return saved;
    });
  }

  private persistEditorVersion<T extends MarkdownDocumentVersion | null>(
    documentId: string, previous: T, prepared: ReturnType<typeof prepareDocumentVersion>,
  ) {
    if (previous?.content_json === prepared.normalizedContentJson) {
      return { version: previous, previous, changed: false, documentContent: prepared.documentContent };
    }
    // 取回评论时存下的正文会比传入的多，回给编辑器的必须是存下的那一份。
    const { version, documentContent } = this.updateDocumentInternal(documentId, prepared);
    rememberSavedEditorContent(this.db, version);
    return { version, previous, changed: true, documentContent };
  }

  // ========== Block 附加数据一致性约束 ==========
  //
  // 所有挂在 blockId 上的卫星数据（pending revisions、block history 等），
  // 在写入前都必须保证对应的 rootBlock 真实存在于最新的 content_json 中。
  //
  // 由于 blockId 目前仅存在于 ProseMirror JSON 结构中，无法通过数据库外键约束，
  // 因此需要在服务层进行一次轻量的结构校验。

  /**
   * 检查指定文档中是否存在给定 blockId 的 rootBlock。
   */
  private blockExists(documentNodeId: string, blockId: string): boolean {
    const doc = this.getDocument(documentNodeId) as { content?: unknown };
    const ids = getCurrentRootBlockIdSetFromDoc(doc);
    return ids.has(blockId);
  }

  /**
   * 断言指定文档中存在给定 blockId 的 rootBlock。
   *
   * 若不存在，则抛出错误，阻止写入任何挂在该 blockId 上的卫星数据，
   * 避免生成无法回收的幽灵卫星数据。
   */
  private assertBlockExists(documentNodeId: string, blockId: string): void {
    const exists = this.blockExists(documentNodeId, blockId);
    if (!exists) {
      throw new Error(
        `[MarkdownDocumentService] 目标块不存在，禁止写入附加数据: documentId=${documentNodeId}, blockId=${blockId}`
      );
    }
  }

  // ========== 块级操作（Phase 7: 块实体唯一来源） ==========

  /**
   * 在指定块后插入一个空 rootBlock（仅结构，无文字内容）
   * 
   * 这是 Phase 7 「块实体唯一来源」的核心方法：
   * - AI 工具调用 insert 操作时，由后端负责在 content_json 中创建块实体
   * - 前端只负责通过 pending revision 应用文本内容（RichDiff）
   * - 确保块实体的创建路径唯一，避免前后端双轨
   * 
   * @param documentNodeId - 文档节点 ID
   * @param anchorBlockId - 锚点块 ID（新块将插入在其后）
   * @param newBlockId - 新块的 ID（由调用方生成）
   * @throws Error 如果找不到锚点块
   */
  insertEmptyBlockAfter(
    documentNodeId: string,
    anchorBlockId: string | null,
    newBlockId: string
  ): void {
    const newDoc = insertPendingRootBlock({
      documentId: documentNodeId,
      document: this.getDocument(documentNodeId),
      anchorBlockId,
      newBlockId,
      // 占位内容块同样进入 Editor 的身份校验；拼接 "-inner" 会在冷加载时被重写，
      // 让未编辑的正文在 Accept 的严格基线比较中被误判为本地修改。
      newInnerBlockId: generateEditorBlockId(),
    });
    this.updateDocument(documentNodeId, newDoc);

    console.log(
      `[insertEmptyBlockAfter] 成功插入空块: newBlockId=${newBlockId}, ` +
      `after anchorBlockId=${anchorBlockId}, documentId=${documentNodeId}`
    );
  }

  // ========== Pending Revisions（AI 修订意图）管理 ==========

  /**
   * 从文档结构中删除指定 blockId 的顶层 rootBlock。
   *
   * 中文说明：
   * - 这是“insert 占位块”的逆操作；
   * - 删除后会触发 updateDocument → orphan cleaner，把挂在该 blockId 上的 pending/history 一并清理干净。
   */
  private removeRootBlockEntity(documentNodeId: string, blockId: string): void {
    this.updateDocument(documentNodeId, removePendingRootBlock({
      documentId: documentNodeId,
      document: this.getDocument(documentNodeId),
      blockId,
    }));
  }

  /**
   * 写入或覆盖某块的 pending revision
   *
   * 若目标 (documentId, blockId) 已存在记录 → 覆盖
   * 若不存在 → 插入新记录
   *
   * @param documentId 文档节点 ID
   * @param blockId 块 ID
   * @param newMarkdown AI 建议的完整块 Markdown
   * @param source 来源标记，默认 'ai'
   * @param meta 可选元数据
   * @returns 写入后的 pending revision 记录
   */
  setPendingRevision(
    documentId: string,
    blockId: string,
    newMarkdown: string,
    source: PendingRevisionSource = 'ai',
    meta?: PendingRevisionMetadata
  ): PendingRevision {
    // 在写入 pending 之前，确保目标块真实存在
    this.assertBlockExists(documentId, blockId);

    return this.runInTransaction(() => {
      if (collectImageAssetIds(meta).length && !getMarkdownImageOwnership(this.db)) {
        throw new Error('Markdown image ownership port is not bound to this database.');
      }
      const pending = this.pendingRevisionsService.setPendingRevision({ documentId, blockId, newMarkdown, source, meta });
      this.reconcileDocumentReferences(documentId);
      this.reconcileImageOwnership(documentId, collectImageAssetIds(meta).length > 0);
      return pending;
    });
  }

  /**
   * 写入 pending revision（工具专用入口，带“语义归一化”）。
   *
   * 解决的问题：
   * - insert 会先在 content_json 创建“空块实体”（占位 rootBlock）；
   * - 如果随后对同一 blockId 再写 delete pending，后端会留下“占位块 + delete pending”，
   *   前端按事实渲染就会出现“删除修订块”（但这块从未真正存在于最终文档里，净效果应为 0）。
   *
   * 归一化规则（确定性，不做猜测）：
   * - 若 existing pending.operation === 'insert' 且 incoming pending.operation === 'delete'：
   *   - 直接从 content_json 删除该占位 rootBlock；
   *   - 由 updateDocument 的 orphan cleaner 自动清掉 pending 行；
   *   - 返回 cancelled=true，表示本次操作已“抵消”，无需再写入 delete pending。
   */
  setPendingRevisionForToolIntent(params: {
    documentId: string;
    blockId: string;
    newMarkdown: string;
    source?: PendingRevisionSource;
    meta?: PendingRevisionMetadata;
  }): { cancelled: boolean; revision?: PendingRevision } {
    const { documentId, blockId, newMarkdown, source = 'ai', meta } = params;

    const existing = this.pendingRevisionsService.getPendingRevisionForBlock(documentId, blockId);
    const normalized = normalizeToolPendingIntent({
      existingMetadataJson: existing?.meta_json ?? null,
      incomingMetadata: meta,
    });
    if (normalized.action === 'cancel_insert') {
      this.removeRootBlockEntity(documentId, blockId);
      console.log(
        `[MarkdownDocumentService] setPendingRevisionForToolIntent: insert+delete 抵消，已删除占位块 `
          + `documentId=${documentId}, blockId=${blockId}`
      );
      return { cancelled: true };
    }

    const revision = this.setPendingRevision(
      documentId,
      blockId,
      newMarkdown,
      source,
      normalized.metadata
    );
    return { cancelled: false, revision };
  }

  /**
   * 工具多块批写入口：将整次写入的占位块增删合并为至多 1 条文档版本快照，
   * 以内存块集合一次校验全部目标块身份，并在事务末尾统一执行一次引用与图片归属对账。
   */
  applyToolPendingBatch(params: {
    readonly documentId: string;
    readonly operations: readonly MarkdownToolPendingBatchOperation[];
  }): readonly MarkdownToolPendingBatchOutcome[] {
    const { documentId, operations } = params;
    if (operations.length === 0) return [];

    return this.runInTransaction(() => {
      let workingDoc = this.getDocument(documentId);
      const pendingMetaByBlock = new Map<string, string | null>(
        this.pendingRevisionsService
          .getPendingRevisions(documentId)
          .map(pending => [pending.target_block_id, pending.meta_json]),
      );

      let docMutated = false;
      let anyIncomingImageAssets = false;
      const removedPlaceholderIds = new Set<string>();
      const pendingWrites: Array<
        | {
            readonly kind: 'set';
            readonly blockId: string;
            readonly newMarkdown: string;
            readonly source: PendingRevisionSource;
            readonly meta?: PendingRevisionMetadata;
          }
        | { readonly kind: 'clear'; readonly blockId: string }
      > = [];
      const outcomes: MarkdownToolPendingBatchOutcome[] = [];

      for (const op of operations) {
        if (op.kind === 'insert') {
          const normalized = normalizeToolPendingIntent({
            existingMetadataJson: null,
            incomingMetadata: op.meta,
          });
          const resolvedMeta = normalized.action === 'cancel_insert' ? op.meta : normalized.metadata;
          if (collectImageAssetIds(resolvedMeta).length > 0) {
            if (!getMarkdownImageOwnership(this.db)) {
              throw new Error('Markdown image ownership port is not bound to this database.');
            }
            anyIncomingImageAssets = true;
          }
          workingDoc = insertPendingRootBlock({
            documentId,
            document: workingDoc,
            anchorBlockId: op.anchorBlockId,
            newBlockId: op.blockId,
            newInnerBlockId: generateEditorBlockId(),
          });
          docMutated = true;
          removedPlaceholderIds.delete(op.blockId);
          pendingWrites.push({
            kind: 'set',
            blockId: op.blockId,
            newMarkdown: op.newMarkdown,
            source: op.source ?? 'ai',
            meta: resolvedMeta,
          });
          pendingMetaByBlock.set(
            op.blockId,
            resolvedMeta ? JSON.stringify(resolvedMeta) : null,
          );
          outcomes.push({ kind: 'applied' });
          continue;
        }

        if (op.kind === 'clear') {
          const existed = pendingMetaByBlock.delete(op.blockId);
          pendingWrites.push({ kind: 'clear', blockId: op.blockId });
          outcomes.push({ kind: 'cleared', removed: existed ? 1 : 0 });
          continue;
        }

        const existingMetaJson = pendingMetaByBlock.get(op.blockId) ?? null;
        const normalized = normalizeToolPendingIntent({
          existingMetadataJson: existingMetaJson,
          incomingMetadata: op.meta,
        });
        if (normalized.action === 'cancel_insert') {
          workingDoc = removePendingRootBlock({
            documentId,
            document: workingDoc,
            blockId: op.blockId,
          });
          docMutated = true;
          removedPlaceholderIds.add(op.blockId);
          pendingMetaByBlock.delete(op.blockId);
          outcomes.push({ kind: 'cancelled' });
          continue;
        }

        if (collectImageAssetIds(normalized.metadata).length > 0) {
          if (!getMarkdownImageOwnership(this.db)) {
            throw new Error('Markdown image ownership port is not bound to this database.');
          }
          anyIncomingImageAssets = true;
        }
        pendingWrites.push({
          kind: 'set',
          blockId: op.blockId,
          newMarkdown: op.newMarkdown,
          source: op.source ?? 'ai',
          meta: normalized.metadata,
        });
        pendingMetaByBlock.set(
          op.blockId,
          normalized.metadata ? JSON.stringify(normalized.metadata) : null,
        );
        outcomes.push({ kind: 'applied' });
      }

      let retainedReferences: readonly import('@app/schemas').DocumentReferenceInput[] = [];
      let committedDoc = workingDoc;
      if (docMutated) {
        const updated = this.updateDocumentInternal(documentId, prepareDocumentVersion(workingDoc), { deferReconcile: true });
        committedDoc = updated.documentContent;
        retainedReferences = updated.retainedReferences;
        if (updated.hasIncomingImageAssets) anyIncomingImageAssets = true;
      }

      const liveBlockIds = getCurrentRootBlockIdSetFromDoc(committedDoc);
      let pendingMutated = false;
      for (const write of pendingWrites) {
        if (write.kind === 'clear') {
          const removed = this.pendingRevisionsService.clearPendingRevision(documentId, write.blockId);
          if (removed > 0) pendingMutated = true;
          continue;
        }
        if (removedPlaceholderIds.has(write.blockId)) continue;
        if (!liveBlockIds.has(write.blockId)) {
          throw new Error(
            `[MarkdownDocumentService] 目标块不存在，禁止写入附加数据: documentId=${documentId}, blockId=${write.blockId}`,
          );
        }
        this.pendingRevisionsService.setPendingRevision({
          documentId,
          blockId: write.blockId,
          newMarkdown: write.newMarkdown,
          source: write.source,
          meta: write.meta,
        });
        pendingMutated = true;
      }

      if (docMutated || pendingMutated) {
        this.reconcileDocumentReferences(documentId, retainedReferences, committedDoc);
        this.reconcileImageOwnership(documentId, anyIncomingImageAssets);
      }

      return outcomes;
    });
  }

  /**
   * 编辑器修订批量提交入口：在单次 SQLite 事务内原子完成正文更新（至多 1 次）、
   * 待审修订清理/重写与 insert 占位块升级，并在事务末尾统一执行一次引用与图片归属对账。
   */
  commitEditorRevisionBatch(params: {
    readonly documentId: string;
    readonly updatedDocument?: MarkdownDocJson;
    readonly currentDocument?: MarkdownDocJson;
    readonly clearBlockIds?: readonly string[];
    readonly setRevisions?: readonly {
      readonly blockId: string;
      readonly newMarkdown: string;
      readonly source: PendingRevisionSource;
      readonly meta?: PendingRevisionMetadata;
    }[];
    readonly resolvePromotedInserts?: (
      committedDoc: MarkdownDocJson,
      remainingPendings: readonly PendingRevision[],
    ) => readonly {
      readonly blockId: string;
      readonly newMarkdown: string;
      readonly source: PendingRevisionSource;
      readonly meta?: PendingRevisionMetadata;
    }[];
  }): {
    readonly documentContent: MarkdownDocJson;
    readonly pendingRevisions: PendingRevision[];
    readonly latestVersion: MarkdownDocumentVersion | null;
  } {
    const { documentId } = params;
    return this.runInTransaction(() => {
      let committedDoc: MarkdownDocJson;
      let latestVersion: MarkdownDocumentVersion | null = null;
      let retainedReferences: readonly import('@app/schemas').DocumentReferenceInput[] = [];
      let anyIncomingImageAssets = false;
      let docMutated = false;

      if (params.updatedDocument) {
        const updated = this.updateDocumentInternal(documentId, prepareDocumentVersion(params.updatedDocument), {
          deferReconcile: true,
        });
        committedDoc = updated.documentContent;
        latestVersion = updated.version;
        retainedReferences = updated.retainedReferences;
        anyIncomingImageAssets = updated.hasIncomingImageAssets;
        docMutated = true;
      } else {
        committedDoc = params.currentDocument ?? this.getDocument(documentId);
      }

      let pendingMutated = false;
      if (params.clearBlockIds && params.clearBlockIds.length > 0) {
        const removed = this.pendingRevisionsService.clearPendingRevisionsForBlocks(
          documentId,
          params.clearBlockIds,
        );
        if (removed > 0) pendingMutated = true;
      }

      let liveBlockIds: Set<string> | null = null;
      const applySetRevisions = (
        items: readonly {
          readonly blockId: string;
          readonly newMarkdown: string;
          readonly source: PendingRevisionSource;
          readonly meta?: PendingRevisionMetadata;
        }[],
      ): void => {
        if (items.length === 0) return;
        liveBlockIds ??= getCurrentRootBlockIdSetFromDoc(committedDoc);
        for (const item of items) {
          if (!liveBlockIds.has(item.blockId)) {
            throw new Error(
              `[MarkdownDocumentService] 目标块不存在，禁止写入附加数据: documentId=${documentId}, blockId=${item.blockId}`,
            );
          }
          if (collectImageAssetIds(item.meta).length > 0) {
            if (!getMarkdownImageOwnership(this.db)) {
              throw new Error('Markdown image ownership port is not bound to this database.');
            }
            anyIncomingImageAssets = true;
          }
          this.pendingRevisionsService.setPendingRevision({
            documentId,
            blockId: item.blockId,
            newMarkdown: item.newMarkdown,
            source: item.source,
            meta: item.meta,
          });
          pendingMutated = true;
        }
      };

      if (params.setRevisions && params.setRevisions.length > 0) {
        applySetRevisions(params.setRevisions);
      }

      let finalPendings = this.pendingRevisionsService.getPendingRevisions(documentId);
      if (params.resolvePromotedInserts && finalPendings.length > 0) {
        const promoted = params.resolvePromotedInserts(committedDoc, finalPendings);
        if (promoted.length > 0) {
          applySetRevisions(promoted);
          finalPendings = this.pendingRevisionsService.getPendingRevisions(documentId);
        }
      }

      if (docMutated || pendingMutated) {
        this.reconcileDocumentReferences(documentId, retainedReferences, committedDoc, finalPendings);
        this.reconcileImageOwnership(documentId, anyIncomingImageAssets);
      }

      return {
        documentContent: committedDoc,
        pendingRevisions: finalPendings,
        latestVersion,
      };
    });
  }

  /**
   * 获取文档下所有 pending revisions
   *
   * @param documentId 文档节点 ID
   * @returns 按 created_at 升序排列的 pending revisions 列表
   */
  getPendingRevisions(documentId: string): PendingRevision[] {
    return this.pendingRevisionsService.getPendingRevisions(documentId);
  }

  /**
   * 获取指定块的 pending revision。
   *
   * 中文说明：
   * - 块级接受/拒绝走后端原子 apply 时，只需要读取当前块的 pending；
   * - 这里保持 MarkdownDocumentService 作为 pending 表访问门面，避免 IPC 层越过服务边界。
   */
  getPendingRevisionForBlock(documentId: string, blockId: string): PendingRevision | null {
    return this.pendingRevisionsService.getPendingRevisionForBlock(documentId, blockId);
  }

  /**
   * 清理指定块的 pending revision
   *
   * @param documentId 文档节点 ID
   * @param blockId 块 ID
   * @returns 删除的记录数
   */
  clearPendingRevision(documentId: string, blockId: string): number {
    return this.runInTransaction(() => {
      const removed = this.pendingRevisionsService.clearPendingRevision(documentId, blockId);
      this.reconcileDocumentReferences(documentId);
      this.reconcileImageOwnership(documentId);
      return removed;
    });
  }

  /**
   * 清理文档下所有 pending revisions
   *
   * @param documentId 文档节点 ID
   * @returns 删除的记录数
   */
  clearAllPendingRevisions(documentId: string): number {
    return this.runInTransaction(() => {
      const removed = this.pendingRevisionsService.clearAllPendingRevisions(documentId);
      this.reconcileDocumentReferences(documentId);
      this.reconcileImageOwnership(documentId);
      return removed;
    });
  }

  /** baseline 与未决修订都仍可见；任一决策提交后立即收敛反向索引。 */
  private readRetainedDocumentReferences(documentId: string, incoming: readonly import('@app/schemas').DocumentReferenceInput[]) {
    if (!incoming.length) return [];
    const previous = this.getLatestVersion(documentId);
    const current = previous ? collectMarkdownDocumentReferences(JSON.parse(previous.content_json)) : [];
    const known = new Set(current.map(reference => JSON.stringify([reference.referenceId, reference.targetDocumentId])));
    if (incoming.every(reference => known.has(JSON.stringify([reference.referenceId, reference.targetDocumentId])))) return current;
    // 只在引入当前正文没有的身份时检查真实历史；正文普通自动保存不扫描历史 JSON。
    // 必须在新版本入库前读取，不能让本次用户输入成为自己的“历史授权”。
    const snapshots = this.db.prepare<[string, string], { json: string }>(`SELECT content_json AS json FROM document_versions WHERE node_id = ? UNION ALL SELECT content_json AS json FROM markdown_block_versions WHERE document_node_id = ?`).all(documentId, documentId);
    return snapshots.flatMap(row => collectMarkdownDocumentReferences(JSON.parse(row.json)));
  }

  reconcileDocumentReferences(
    documentId: string,
    retained: readonly import('@app/schemas').DocumentReferenceInput[] = [],
    preloadedDoc?: MarkdownDocJson,
    preloadedPendings?: readonly PendingRevision[],
  ): void {
    const port = getMarkdownDocumentReferences(this.db); if (!port) return;
    const current = collectMarkdownDocumentReferences(preloadedDoc ?? this.getDocument(documentId));
    const pending = pendingDocumentReferenceBindings(
      preloadedPendings ? [...preloadedPendings] : this.getPendingRevisions(documentId),
    ).map(binding => ({ referenceId: binding.referenceId, targetDocumentId: binding.targetDocumentId, kind: 'inline' as const }));
    const references = [...new Map([...current, ...pending].map(reference => [reference.referenceId, reference])).values()];
    port.replace(documentId, references, retained);
  }

  prepareRemainingReferenceRevision(documentId: string, baseline: MarkdownDocJson, pending: PendingRevision, remainingContent: MarkdownDocJson, remainingMarkdown: string) {
    return prepareRemainingReferenceRevision({ port: getMarkdownDocumentReferences(this.db), documentId, baseline, pending, remainingContent, remainingMarkdown });
  }

  hydratePendingDocumentReferences(content: unknown, metadata: unknown) {
    return hydratePendingDocumentReferences(getMarkdownDocumentReferences(this.db), content, metadata);
  }

  /** 归属变化与正文/Pending 同事务，拒绝后仅释放不再被任何历史快照引用的资产。 */
  reconcileImageOwnership(documentId: string, hasIncomingAssets = false): void {
    const port = getMarkdownImageOwnership(this.db);
    if (!port) return;
    // 普通文字文档不扫描全部历史 JSON；曾持有受管图片或本次引入图片才需要可达性核算。
    if (!hasIncomingAssets && !port.hasManagedImages(documentId)) return;
    const snapshots = this.db.prepare<[string, string, string], { json: string }>(`
      SELECT content_json AS json FROM document_versions WHERE node_id = ?
      UNION ALL SELECT content_json AS json FROM markdown_block_versions WHERE document_node_id = ?
      UNION ALL SELECT meta_json AS json FROM markdown_block_pending_revisions WHERE document_node_id = ? AND meta_json IS NOT NULL
    `).all(documentId, documentId, documentId);
    const retained = new Set(snapshots.flatMap(row => collectImageAssetIds(JSON.parse(row.json))));
    port.reconcile(documentId, [...retained]);
  }

}
