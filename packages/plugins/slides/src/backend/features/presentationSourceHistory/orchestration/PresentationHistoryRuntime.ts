import { DocumentHistoryError, planDocumentVersionRetention } from '@plugin/backend/documentHistory';
import {
  DocumentVersionDiffError,
  resolveDocumentDiffVersionPair,
  type DocumentRetainedHistorySnapshot,
  type DocumentVersionTarget,
} from '@plugin/backend/documentVersionDiff';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { DocumentVersionRestoreRequest, DocumentVersionSummary } from '@app/schemas';
import type { DocumentDiffVersionEntry } from '@app/schemas/document-version-diff';
import type { SlidesManualEditExpectedBase, DeckSpec, PresentationRenderModel } from '@plugin/slides/shared';
import { PresentationStaleBaseError, type PresentationRepositoryPort, type PresentationRevisionRecord } from '../../../persistence/definitions/presentationRepository';
import { PresentationHistoryRepository } from '../infrastructure/PresentationHistoryRepository';
import { PresentationRevisionScope, type PresentationRevisionAsset } from './PresentationRevisionScope';
import { planPresentationSourceCompaction } from '../functions/planPresentationSourceCompaction';
import { reconstructPresentationSources } from '../functions/presentationSourceRevisionCodec';
import { PresentationSourceConsistencyError } from '../definitions/presentationSourceRevision';
import { PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS } from '../definitions/presentationHistoryMaintenance';

export interface PresentationHistoryRuntimeDependencies {
  readonly history: PresentationHistoryRepository;
  readonly documents: PresentationRepositoryPort;
  readonly scope: PresentationRevisionScope;
  readonly compile: (input: { nodeId: string; source: string; themeJson?: string }) => Promise<DeckSpec>;
  readonly render: (documentId: string, version: DocumentVersionSummary, deck: DeckSpec) => Promise<PresentationRenderModel>;
  readonly assemble: (documentId: string, deck: DeckSpec) => Promise<Buffer>;
  readonly release: (documentId: string, assetIds: readonly string[]) => void;
  readonly requiredVersions?: (documentId: string, currentRevisionId: string) => readonly string[];
  readonly reportFailure: (documentId: string, error: unknown) => void;
}

export class PresentationHistoryRuntime {
  private readonly scheduledMaintenance = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly activeMaintenance = new Set<Promise<void>>();
  private stopped = false;
  constructor(private readonly deps: PresentationHistoryRuntimeDependencies) {}

  list(documentId: string): DocumentVersionSummary[] { return this.deps.history.list(documentId); }

  /**
   * 带来源的版本列表与某一版源码，给 Agent 看“谁在什么时候改了什么”。
   * 放进文稿作用域读，避开后台重链在同一时刻改写这条 checkpoint/patch 链。
   */
  listRevisions(documentId: string): Promise<PresentationRevisionRecord[]> {
    return this.deps.scope.run(documentId, () => this.deps.documents.listRevisions(documentId));
  }

  readVersionSource(documentId: string, versionNumber: number): Promise<string> {
    return this.deps.scope.run(documentId, () => this.readSource(documentId, versionNumber));
  }

  private async readDiffEntries(documentId: string): Promise<{
    readonly versions: DocumentDiffVersionEntry[];
    readonly hasUnresolvedDraft: boolean;
  }> {
    const snapshot = this.deps.history.snapshot(documentId);
    const revisions = await this.deps.documents.listRevisions(documentId);
    const originById = new Map(revisions.map(record => [record.revisionId, record.origin]));
    return {
      hasUnresolvedDraft: Boolean(snapshot.draftKey),
      versions: snapshot.versions.map(version => {
        const origin = originById.get(version.versionId);
        return {
          versionId: version.versionId,
          order: version.order,
          createdAt: Math.max(0, Math.trunc(version.createdAt)),
          isCurrent: version.isCurrent,
          ...(version.restoredFrom ? {
            restoredFrom: {
              versionId: version.restoredFrom.versionId,
              createdAt: Math.max(0, Math.trunc(version.restoredFrom.createdAt)),
            },
          } : {}),
          ...(origin ? { revisionKind: origin } : {}),
        };
      }),
    };
  }

  listRetainedForDiff(documentId: string): Promise<DocumentRetainedHistorySnapshot> {
    return this.deps.scope.run(documentId, async () => {
      const { versions, hasUnresolvedDraft } = await this.readDiffEntries(documentId);
      return { versions, hasPendingChanges: hasUnresolvedDraft };
    });
  }

  private async readDiffSource(documentId: string, order: number): Promise<string> {
    try {
      return await this.readSource(documentId, order);
    } catch (error) {
      if (error instanceof DocumentHistoryError) {
        throw new DocumentVersionDiffError(
          error.code === 'version_corrupt' ? 'version_corrupt' : 'version_not_found',
          `Presentation version ${order}: ${error.code}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  resolveAndReadDiffPair(input: {
    readonly documentId: string;
    readonly from: DocumentVersionTarget;
    readonly to: DocumentVersionTarget;
  }): Promise<{
    readonly from: DocumentDiffVersionEntry;
    readonly to: DocumentDiffVersionEntry;
    readonly beforeSource: string;
    readonly afterSource: string;
    readonly hasUnresolvedDraft: boolean;
  }> {
    return this.deps.scope.run(input.documentId, async () => {
      const { versions, hasUnresolvedDraft } = await this.readDiffEntries(input.documentId);
      const pair = resolveDocumentDiffVersionPair(versions, {
        from: input.from,
        to: input.to,
      });
      const [beforeSource, afterSource] = await Promise.all([
        this.readDiffSource(input.documentId, pair.from.order),
        this.readDiffSource(input.documentId, pair.to.order),
      ]);
      return {
        from: pair.from,
        to: pair.to,
        beforeSource,
        afterSource,
        hasUnresolvedDraft,
      };
    });
  }

  preview(documentId: string, versionId: string): Promise<PresentationRenderModel> {
    return this.deps.scope.run(documentId, async () => {
      const version = this.requireVersion(documentId, versionId);
      const deck = await this.compileVersion(documentId, version);
      return this.deps.render(documentId, version, deck);
    });
  }

  restore(request: DocumentVersionRestoreRequest, recordDocumentChange?: BackendPluginDocumentChangeRecorder): Promise<DocumentVersionSummary> {
    return this.deps.scope.run(request.documentId, async () => {
      const current = await this.deps.documents.getPresentation(request.documentId);
      if (!current) throw new DocumentHistoryError('document_not_found');
      if (current.currentRevisionId !== request.expectedCurrentVersionId) throw new DocumentHistoryError('version_conflict');
      const version = this.requireVersion(request.documentId, request.versionId);
      const source = await this.readSource(request.documentId, version.order);
      const deck = await this.deps.compile({ nodeId: request.documentId, source, ...this.deps.history.readContext(version.versionId) });
      const pptxBuffer = await this.deps.assemble(request.documentId, deck);
      try {
        const result = await this.deps.documents.commitPresentation(request.documentId, deck, {
          pptxBuffer, deckSource: source, baseRevisionId: current.currentRevisionId,
          baseRevision: current.currentRevision, origin: 'restore', recordDocumentChange,
          restoredFrom: { versionId: version.versionId, createdAt: version.createdAt },
        });
        return this.requireVersion(request.documentId, result.revisionId);
      } catch (error) {
        if (error instanceof PresentationStaleBaseError) throw new DocumentHistoryError('version_conflict');
        throw error;
      }
    });
  }

  /** 人工撤销通过可重入 revision scope 复用历史源码/主题，但不等待 PPTX，也不倒退 current 指针。 */
  async commitDeferredRestore(input: {
    documentId: string; versionId: string; expectedBase: SlidesManualEditExpectedBase;
    receipt: { commandId: string; payloadDigest: string };
    recordDocumentChange?: BackendPluginDocumentChangeRecorder;
  }): Promise<{ versionId: string; versionNumber: number; deckSpec: DeckSpec }> {
    return this.deps.scope.run(input.documentId, async () => {
      const version = this.requireVersion(input.documentId, input.versionId);
      const source = await this.readSource(input.documentId, version.order);
      const deckSpec = await this.deps.compile({ nodeId: input.documentId, source, ...this.deps.history.readContext(version.versionId) });
      const result = await this.deps.documents.commitPresentation(input.documentId, deckSpec, {
        deferPptx: true, deckSource: source, baseRevisionId: input.expectedBase.revisionId,
        baseRevision: input.expectedBase.revision, expectedDraftState: 'absent', origin: 'edit',
        revisionContext: { versionId: version.versionId }, manualEditReceipt: input.receipt,
        ...(input.recordDocumentChange ? { recordDocumentChange: input.recordDocumentChange } : {}),
    });
    return { versionId: result.revisionId, versionNumber: result.revision, deckSpec };
    });
  }

  requestMaintenance(documentId: string): void {
    // 停用期间可能仍有已接纳提交的 continuation；后台维护不能重新获得已释放的生命周期。
    if (this.stopped) return;
    const previous = this.scheduledMaintenance.get(documentId);
    if (previous) clearTimeout(previous);
    // scope.run 的微任务不是后台空闲任务：同步重链可能抢在提交回执的 continuation 前执行。
    // 文档静默一段时间后再进入同一作用域，合并连续保存，也不改变资产释放的互斥边界。
    const timer = setTimeout(() => {
      this.scheduledMaintenance.delete(documentId);
      const task = this.compact(documentId).catch(error => this.deps.reportFailure(documentId, error));
      this.activeMaintenance.add(task);
      void task.finally(() => this.activeMaintenance.delete(task));
    }, PRESENTATION_HISTORY_MAINTENANCE_IDLE_MS);
    timer.unref();
    this.scheduledMaintenance.set(documentId, timer);
  }

  /** 插件停止时先取消尚未开始的维护，再等正在持锁的维护完成，随后才允许关闭 worker/数据库。 */
  async dispose(): Promise<void> {
    this.stopped = true;
    for (const timer of this.scheduledMaintenance.values()) clearTimeout(timer);
    this.scheduledMaintenance.clear();
    await Promise.all(this.activeMaintenance);
  }

  compact(documentId: string): Promise<void> {
    return this.deps.scope.run(documentId, async () => {
      const snapshot = this.deps.history.snapshot(documentId);
      if (snapshot.versions.length === 0) return;
      const keep = new Set(planDocumentVersionRetention(snapshot.versions).keepVersionIds);
      if (snapshot.draftBaseId) keep.add(snapshot.draftBaseId);
      const current = snapshot.versions.find(version => version.isCurrent);
      if (current) for (const id of this.deps.requiredVersions?.(documentId, current.versionId) ?? []) keep.add(id);
      const plan = planPresentationSourceCompaction(snapshot.sources, [...keep]);
      const backfill = new Map<string, { sourceTheme: DeckSpec['theme']; assets: readonly PresentationRevisionAsset[] }>();
      // 老版本只有源码：只读重建保留点，全部成功后才允许重链和释放资产。
      for (const { revision, source } of reconstructPresentationSources(plan.retained)) {
        if (this.deps.history.readContext(revision.revisionId)) continue;
        const deck = await this.deps.compile({ nodeId: documentId, source });
        const version = this.requireVersion(documentId, revision.revisionId);
        await this.deps.render(documentId, version, deck);
        backfill.set(revision.revisionId, { sourceTheme: this.deps.scope.readSourceTheme(), assets: this.deps.scope.take(documentId) });
      }
      this.deps.history.compact(documentId, snapshot, plan, backfill);
      this.deps.history.releasePending(documentId, assets => this.deps.release(documentId, assets));
    });
  }

  private requireVersion(documentId: string, versionId: string): DocumentVersionSummary {
    const version = this.list(documentId).find(row => row.versionId === versionId);
    if (!version) throw new DocumentHistoryError('version_not_found');
    return version;
  }
  private async readSource(documentId: string, order: number): Promise<string> {
    try {
      const source = await this.deps.documents.getRevisionSource(documentId, order);
      if (source === null) throw new DocumentHistoryError('version_not_found');
      return source;
    } catch (error) {
      if (error instanceof PresentationSourceConsistencyError) throw new DocumentHistoryError('version_corrupt');
      throw error;
    }
  }
  private async compileVersion(documentId: string, version: DocumentVersionSummary): Promise<DeckSpec> {
    const source = await this.readSource(documentId, version.order);
    return this.deps.compile({ nodeId: documentId, source, ...this.deps.history.readContext(version.versionId) });
  }
}
