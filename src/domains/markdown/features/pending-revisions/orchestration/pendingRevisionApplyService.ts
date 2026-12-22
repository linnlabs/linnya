import { createDefaultMarkdownDocument } from '../../document-lifecycle';
import { importPendingMarkdownRootBlock } from './importPendingMarkdownRootBlock';
import { preparePendingReplacements } from './preparePendingReplacements';
import { projectRemainingListMarkdown } from '../functions/markdownPreviewBlocks';
import {
  assertRevisionFreeBaseline,
  prepareEditorRevisionCommit,
  remainingRevisionMetadata,
  finalizeResolvedRevisionBaseline,
  promotePendingInserts,
} from '../functions/prepareEditorRevisionCommit';
import type { MarkdownRevisionCommit, MarkdownRevisionSnapshot, MarkdownRootEdit } from '@app/schemas';
import { projectMarkdownEditorPendingRevisions } from '../functions/projectMarkdownEditorPendingRevisions';
import { assertMarkdownRevisionExpectation } from '../functions/assertMarkdownRevisionExpectation';
/**
 * @file pendingRevisionApplyService.ts
 * @description 文档级 Pending Revision 一次性应用服务。
 *
 * 设计目标：
 * - Accept/Reject All 不再让前端逐块触发 ProseMirror transaction；
 * - 后端在 docJson 层一次性合并 pending，并在同一个 SQLite 事务里保存正文与清理 pending；
 * - 异步 Markdown 解析放在事务外，事务内只做同步校验与落库。
 */

import {
  importMarkdownToDocJson,
  type MarkdownDocJson,
  validateMarkdownDocJson,
} from '../../normalization/runtime';
import { MarkdownDocumentNotFoundError, type MarkdownDocumentService } from '../../document-storage';
import type { PendingRevision, PendingRevisionMetadata } from '../definitions/pendingRevision';
import type {
  MarkdownImporter,
  PreparedPendingReplacement,
} from '../definitions/pendingRevisionApply';
import {
  applyAcceptedPendingsToDocument,
  applyRejectedPendingsToDocument,
  isMarkdownDocJson,
  parsePendingMetadata,
} from '../functions/pendingRevisionApplyRules';

type CommittedMarkdownRevision = MarkdownRevisionSnapshot & { content: MarkdownDocJson };

/** 提交前读到的正文、版本与修订；事务内据此判断期间有没有别的写入。 */
interface InitialRevisionState {
  readonly pendings: PendingRevision[];
  readonly version: { readonly version_number: number; readonly content_json: string };
  readonly document: MarkdownDocJson;
}

export class PendingRevisionApplyService {
  constructor(
    private readonly markdownService: MarkdownDocumentService,
    private readonly importer: MarkdownImporter = importMarkdownToDocJson
  ) {}

  /** 单块编辑复用已验证的旧块。数据库读取、跨块校验和更新在同一个同步事务中完成。 */
  commitRootEdit(
    request: MarkdownRootEdit,
    checkSnapshot: (snapshot: CommittedMarkdownRevision, contentJson: string) => void,
    onChange?: (before: number, after: number) => void,
  ) {
    const { rootIndex } = request;
    return this.markdownService.runInTransaction(() => {
      const saved = this.markdownService.saveEditorRootEdit(request);
      if (!saved) return { status: 'stale' } as const;
      const root = saved.documentContent.content[rootIndex];
      const versionNumber = saved.version.version_number;
      // 这些检查也在事务内，未通过时连同引用、图片投影和版本一起撤销。
      assertRevisionFreeBaseline(saved.documentContent);
      checkSnapshot({ content: saved.documentContent, versionNumber, pendingRevisions: [] }, saved.version.content_json);
      if (saved.changed) onChange?.(saved.previous.version_number, versionNumber);
      return { status: 'saved', versionNumber, root } as const;
    });
  }

  /** Editor 保存、块决策和文档决策共用一个带版本校验的提交入口。 */
  async commitEditorRevision(
    request: MarkdownRevisionCommit,
    onChange?: (before: number, after: number) => void,
    options?: {
      readonly signal?: AbortSignal;
      readonly checkSnapshot?: (snapshot: CommittedMarkdownRevision, contentJson?: string) => void;
    },
  ): Promise<CommittedMarkdownRevision> {
    const initial = this.readInitial(request);
    const initialDoc = initial.document;
    // replaced：需要后端按提议整块替换的 Pending；Editor 已合并的块不在其中，但同样随本次接受清除。
    const { baseline, selected, decision, replaced } = prepareEditorRevisionCommit(
      request,
      initialDoc,
      initial.pendings
    );
    const prepared =
      decision?.mode === 'accept'
        ? await preparePendingReplacements({
            document: baseline,
            pendings: replaced,
            importer: this.importer,
            signal: options?.signal,
            hydrateReferences: (content, metadata) =>
              this.markdownService.hydratePendingDocumentReferences(content, metadata),
          })
        : new Map<string, PreparedPendingReplacement>();

    const remaining = new Map<
      string,
      { readonly markdown: string; readonly metadata: PendingRevisionMetadata }
    >();
    if (decision?.mode === 'resolve' && decision.remainingMarkdown !== null) {
      for (const pending of selected) {
        options?.signal?.throwIfAborted();
        const imported = await importPendingMarkdownRootBlock(
          decision.remainingMarkdown, this.importer, parsePendingMetadata(pending.meta_json),
        );
        const preparedRemaining = this.markdownService.prepareRemainingReferenceRevision(
          request.documentId, baseline, pending,
          { type: 'doc', content: imported ? [imported] : [] }, decision.remainingMarkdown,
        );
        remaining.set(pending.id, {
          ...preparedRemaining,
          markdown: projectRemainingListMarkdown(baseline, initial.pendings, pending.target_block_id, preparedRemaining),
        });
      }
    }

    // 等待异步导入时窗口可能已经关闭。只在同步写事务开始之前接纳取消。
    options?.signal?.throwIfAborted();
    return this.commitPrepared({ request, initial, baseline, selected, decision, replaced, prepared, remaining }, onChange, options?.checkSnapshot);
  }

  /**
   * 只提交正文、不处理修订：没有异步解析，整段同步完成。要把几篇文档的改动放进同一个外层事务的调用方用它
   * （例如抽成新笔记）：async 入口里抛出的校验错误会变成 Promise 拒绝，外层同步事务察觉不到，会照常提交。
   */
  commitEditorBaseline(
    request: Omit<MarkdownRevisionCommit, 'decision'>,
    onChange?: (before: number, after: number) => void,
  ): CommittedMarkdownRevision {
    const initial = this.readInitial(request);
    const { baseline, selected } = prepareEditorRevisionCommit(request, initial.document, initial.pendings);
    return this.commitPrepared({
      request, initial, baseline, selected, decision: undefined, replaced: [], prepared: new Map(), remaining: new Map(),
    }, onChange);
  }

  private readInitial(request: Pick<MarkdownRevisionCommit, 'documentId' | 'expectedVersionNumber' | 'expectedPending'>): InitialRevisionState {
    const pendings = this.markdownService.getPendingRevisions(request.documentId);
    const version = this.markdownService.getLatestVersion(request.documentId);
    if (!version) throw new MarkdownDocumentNotFoundError(request.documentId);
    assertMarkdownRevisionExpectation(request, version.version_number, pendings);
    return { pendings, version, document: this.readMarkdownDoc(request.documentId) };
  }

  /** 事务内只做同步校验与落库；异步准备（解析提议的 Markdown）已在调用方完成。 */
  private commitPrepared(
    input: {
      readonly request: Pick<MarkdownRevisionCommit, 'documentId' | 'expectedVersionNumber' | 'expectedPending'>;
      readonly initial: InitialRevisionState;
      readonly baseline: MarkdownDocJson;
      readonly selected: readonly PendingRevision[];
      readonly decision: MarkdownRevisionCommit['decision'];
      readonly replaced: readonly PendingRevision[];
      readonly prepared: ReadonlyMap<string, PreparedPendingReplacement>;
      readonly remaining: ReadonlyMap<string, { readonly markdown: string; readonly metadata: PendingRevisionMetadata }>;
    },
    onChange?: (before: number, after: number) => void,
    checkSnapshot?: (snapshot: CommittedMarkdownRevision, contentJson?: string) => void,
  ): CommittedMarkdownRevision {
    const { request, baseline, selected, decision, replaced, prepared, remaining } = input;
    const initialVersion = input.initial.version;
    const initialDoc = input.initial.document;
    return this.markdownService.runInTransaction(() => {
      const version = this.markdownService.getLatestVersion(request.documentId);
      if (!version) throw new MarkdownDocumentNotFoundError(request.documentId);
      const pendings = this.markdownService.getPendingRevisions(request.documentId);
      assertMarkdownRevisionExpectation(request, version.version_number, pendings);
      const merged =
        decision?.mode === 'accept'
          ? applyAcceptedPendingsToDocument({ docJson: baseline, pendings: replaced, prepared })
          : decision?.mode === 'reject'
            ? applyRejectedPendingsToDocument({ docJson: baseline, pendings: selected })
            : finalizeResolvedRevisionBaseline(baseline, selected, decision);
      // Markdown 必须保留一个可编辑空块；最后一块被删除时生成新的正文身份。
      const applied = merged.content.length > 0 ? merged : createDefaultMarkdownDocument();
      validateMarkdownDocJson(applied);
      const currentDoc =
        version.content_json === initialVersion.content_json
          ? initialDoc
          : this.readMarkdownDoc(request.documentId);
      const needsDocumentUpdate = JSON.stringify(applied) !== JSON.stringify(currentDoc);

      const clearBlockIds: string[] = [];
      const setRevisions: Array<{
        readonly blockId: string;
        readonly newMarkdown: string;
        readonly source: PendingRevision['source'];
        readonly meta?: PendingRevisionMetadata;
      }> = [];
      for (const pending of selected) {
        if (decision?.mode === 'resolve' && decision.remainingMarkdown !== null) {
          const preparedRemaining = remaining.get(pending.id);
          if (!preparedRemaining) throw new Error('Remaining revision was not prepared.');
          setRevisions.push({
            blockId: pending.target_block_id,
            newMarkdown: preparedRemaining.markdown,
            source: pending.source,
            meta: {
              ...preparedRemaining.metadata,
              operation: remainingRevisionMetadata(pending, baseline, preparedRemaining.markdown)
                .operation,
            },
          });
        } else {
          clearBlockIds.push(pending.target_block_id);
        }
      }

      const committed = this.markdownService.commitEditorRevisionBatch({
        documentId: request.documentId,
        ...(needsDocumentUpdate ? { updatedDocument: applied } : { currentDocument: currentDoc }),
        clearBlockIds,
        setRevisions,
        resolvePromotedInserts: (committedDoc, remainingPendings) =>
          promotePendingInserts(committedDoc, remainingPendings).map(({ pending, metadata }) => ({
            blockId: pending.target_block_id,
            newMarkdown: pending.new_markdown,
            source: pending.source,
            meta: metadata,
          })),
      });

      const latestVersionNumber = committed.latestVersion?.version_number ?? version.version_number;
      const snapshot = {
        content: committed.documentContent,
        pendingRevisions: projectMarkdownEditorPendingRevisions(committed.pendingRevisions),
        versionNumber: latestVersionNumber,
      };
      // 决策可能扩展正文，也可能只更新 Pending。校验最终结果失败时，两者必须一起撤销。
      checkSnapshot?.(snapshot, committed.latestVersion?.content_json);
      // 用户接受或拒绝也会改变提议，正文版本可能保持原值。
      if (latestVersionNumber !== version.version_number || selected.length > 0) {
        onChange?.(version.version_number, latestVersionNumber);
      }
      return snapshot;
    });
  }

  private readMarkdownDoc(documentId: string): MarkdownDocJson {
    const docUnknown: unknown = this.markdownService.getDocument(documentId);
    if (!isMarkdownDocJson(docUnknown)) {
      throw new Error(`[PendingRevisionApplyService] 文档结构异常: documentId=${documentId}`);
    }
    return docUnknown;
  }
}
