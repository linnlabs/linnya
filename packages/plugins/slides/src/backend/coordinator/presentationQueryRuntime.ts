import { Logger } from '@plugin/backend/workspaceRuntime';
import { PresentationViewSnapshotRuntime } from '../features/presentationViewSnapshot';
import type { ViewReadRequest, ViewReadResponse, ViewHeader } from '@plugin/slides/shared/presentationViewSnapshot';
import type {
  DeckSpec,
  DeckPreview,
  PresentationInfo,
  PresentationRenderModel,
  SlidesDocumentBuildState,
} from '@plugin/slides/shared';
import { PresentationNotFoundError, PresentationUnresolvedDraftError, toSlidesDraftStatus } from '../persistence';
import type {
  DeckAssembleOptions,
  ExportedPresentationFile,
  PresentationDraftRepositoryPort,
  PresentationDocumentIdentity,
  PresentationDocumentQueryPort,
  PresentationPreviewSourceRecord,
  PresentationRenderSourceRecord,
  PresentationSourceKind,
  WorkspacePresentationPort,
} from './types.js';
import type { PresentationPptxArtifactPort } from '../features/presentationPptxArtifact/index.js';
import {
  createSlidesEngineExecutionContext,
  type SlidesEngineExecutionAdapter,
  type SlidesEngineExecutionScope,
  type SlidesEngineRenderModelSnapshot,
} from '../engine/types';
import type { CodegenDeckBuilderPort } from './presentationCodegenRuntime';
import {
  toSlidesEnginePreviewSnapshot,
  toSlidesEngineRenderModelSnapshot,
  toSlidesEngineVersionSnapshot,
} from './functions/presentationDocumentSnapshot.js';
import { deckSpecHasSourceSpan } from '../engine/coordinator/deckSpecSourceSpans.js';

interface RenderModelDeckSpecResolution {
  readonly deckSpec: DeckSpec;
  readonly canEditSourceSelection: boolean;
}

export interface PresentationRenderModelSnapshot {
  readonly version: SlidesEngineRenderModelSnapshot;
  readonly renderModel: PresentationRenderModel;
}

export interface PresentationQueryRuntimeDeps {
  readonly presentationRepo: PresentationDocumentQueryPort;
  readonly workspaceService?: WorkspacePresentationPort;
  readonly draftRepo?: PresentationDraftRepositoryPort;
  readonly engine: SlidesEngineExecutionAdapter;
  readonly getCodegenDeckBuilder: () => CodegenDeckBuilderPort;
  readonly pptxArtifacts: PresentationPptxArtifactPort;
  /** 查询前把落后于当前排版合同的物化升级到最新，见 presentationLayoutRefresh。 */
  readonly layoutRefresh: { ensureCurrent(nodeId: string): Promise<void> };
}

/**
 * 演示文稿只读查询运行时。
 *
 * 中文说明：
 * - 这里集中 compiled-version 查询路径：inspect/export/preview/render model/source kind；
 * - mutation 路径仍留在 PptCoordinator，避免 query 与编辑保存逻辑互相牵连；
 * - sourceSpan 恢复属于 render-model 查询能力，也收在这里，防止 coordinator 继续膨胀。
 */
export class PresentationQueryRuntime {
  private identityMaterialization?: { readonly nodeId: string; readonly revisionId: string; readonly source: string; readonly deckSpec: DeckSpec };
  private readonly viewSnapshots = new PresentationViewSnapshotRuntime(nodeId => this.captureView(nodeId));

  readViewSnapshot(request: ViewReadRequest): Promise<ViewReadResponse> {
    return this.viewSnapshots.read(request);
  }

  private async captureView(nodeId: string) {
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const source = await this.deps.presentationRepo.getPresentationViewSource(nodeId);
    if (!source) throw new PresentationNotFoundError(nodeId);
    const { buildState, draftSourceHash } = source;
    if (buildState.state === 'draft') {
      return { header: { buildState, draftSourceHash, preview: null, render: null }, renderModel: null };
    }
    const version = toSlidesEngineRenderModelSnapshot(source);
    const resolution = await this.resolveRenderModelDeckSpec(nodeId, version);
    const resolved = { ...source, deckSpec: resolution.deckSpec };
    const [preview, renderModel] = await Promise.all([
      this.deps.engine.buildPreview({ nodeId, version: toSlidesEnginePreviewSnapshot(resolved),
        context: this.createEngineContext('buildPreview', { nodeId, versionId: version.id }) }),
      this.buildRenderModel(nodeId, { ...version, deckSpec: resolution.deckSpec }, resolution.canEditSourceSelection, true),
    ]);
    const render = { presentationId: renderModel.presentationId, title: renderModel.title, version: renderModel.version,
      sourceKind: renderModel.sourceKind, slideSize: renderModel.slideSize, capabilities: renderModel.capabilities };
    const header: ViewHeader = { buildState, preview, render };
    return { header, renderModel };
  }

  constructor(private readonly deps: PresentationQueryRuntimeDeps) {}

  async inspect(nodeId: string): Promise<PresentationInfo> {
    this.assertNoPendingCodegenDraft(nodeId, 'inspect');
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const document = await this.deps.pptxArtifacts.loadCurrent(nodeId);
    const version = toSlidesEngineVersionSnapshot(document);
    return this.deps.engine.inspectPresentation({
      nodeId,
      version,
      assembleOptions: this.buildDeckAssembleOptions(
        nodeId,
        await this.resolvePresentationProjectId(nodeId)
      ),
      context: this.createEngineContext('inspectPresentation', {
        nodeId,
        versionId: version.id,
      }),
    });
  }

  async export(nodeId: string): Promise<ExportedPresentationFile> {
    this.assertNoPendingCodegenDraft(nodeId, 'export');
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const document = await this.deps.pptxArtifacts.loadCurrent(nodeId);
    const version = toSlidesEngineVersionSnapshot(document);
    return this.deps.engine.exportPresentation({
      nodeId,
      version,
      assembleOptions: this.buildDeckAssembleOptions(
        nodeId,
        await this.resolvePresentationProjectId(nodeId)
      ),
      context: this.createEngineContext('exportPresentation', {
        nodeId,
        versionId: version.id,
      }),
    });
  }

  async getPreview(nodeId: string): Promise<DeckPreview> {
    this.assertNoPendingCodegenDraft(nodeId, 'preview');
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const source = await this.requirePresentationPreviewSource(nodeId);
    const version = toSlidesEnginePreviewSnapshot(source);
    return this.deps.engine.buildPreview({
      nodeId,
      version,
      context: this.createEngineContext('buildPreview', {
        nodeId,
        versionId: version.id,
      }),
    });
  }

  async getRenderModel(nodeId: string): Promise<PresentationRenderModel> {
    this.assertNoPendingCodegenDraft(nodeId, 'render model');
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const source = await this.requirePresentationRenderSource(nodeId);
    const version = toSlidesEngineRenderModelSnapshot(source);
    const resolution = await this.resolveRenderModelDeckSpec(nodeId, version);
    return await this.buildRenderModel(
      nodeId,
      { ...version, deckSpec: resolution.deckSpec },
      resolution.canEditSourceSelection,
    );
  }

  async getRenderModelSnapshot(nodeId: string): Promise<PresentationRenderModelSnapshot> {
    this.assertNoPendingCodegenDraft(nodeId, 'render model');
    await this.deps.layoutRefresh.ensureCurrent(nodeId);
    const source = await this.requirePresentationRenderSource(nodeId);
    const version = toSlidesEngineRenderModelSnapshot(source);
    const resolution = await this.resolveRenderModelDeckSpec(nodeId, version);
    const renderModelVersion = { ...version, deckSpec: resolution.deckSpec };
    const renderModel = await this.buildRenderModel(
      nodeId,
      renderModelVersion,
      resolution.canEditSourceSelection,
    );
    return {
      version: renderModelVersion,
      renderModel,
    };
  }

  async getSourceKind(nodeId: string): Promise<PresentationSourceKind> {
    await this.requirePresentationIdentity(nodeId);
    return 'generated';
  }

  async getDocumentBuildState(nodeId: string): Promise<SlidesDocumentBuildState> {
    const document = await this.requirePresentationIdentity(nodeId);
    const draft = this.deps.draftRepo?.get(nodeId) ?? null;
    if (draft) {
      return {
        state: 'draft',
        presentationId: nodeId,
        versionId: document.currentRevisionId,
        versionNumber: document.currentRevision,
        sourceHash: document.sourceHash,
        draftStatus: toSlidesDraftStatus(draft),
      };
    }
    return {
      state: 'ready',
      presentationId: nodeId,
      versionId: document.currentRevisionId,
      versionNumber: document.currentRevision,
      sourceHash: document.sourceHash,
    };
  }

  private async requirePresentationIdentity(nodeId: string): Promise<PresentationDocumentIdentity> {
    const identity = await this.deps.presentationRepo.getPresentationIdentity(nodeId);
    if (!identity) {
      throw new PresentationNotFoundError(nodeId);
    }
    return identity;
  }

  private async requirePresentationPreviewSource(
    nodeId: string,
  ): Promise<PresentationPreviewSourceRecord> {
    const source = await this.deps.presentationRepo.getPresentationPreviewSource(nodeId);
    if (!source) {
      throw new PresentationNotFoundError(nodeId);
    }
    return source;
  }

  private async requirePresentationRenderSource(
    nodeId: string,
  ): Promise<PresentationRenderSourceRecord> {
    const source = await this.deps.presentationRepo.getPresentationRenderSource(nodeId);
    if (!source) {
      throw new PresentationNotFoundError(nodeId);
    }
    return source;
  }

  private async buildRenderModel(
    nodeId: string,
    version: SlidesEngineRenderModelSnapshot,
    canEditSourceSelection: boolean,
    displayImages = false,
  ): Promise<PresentationRenderModel> {
    const projectId = await this.resolvePresentationProjectId(nodeId);
    return await this.deps.engine.buildRenderModel({
      nodeId,
      version,
      assembleOptions: this.buildDeckAssembleOptions(nodeId, projectId),
      context: this.createEngineContext('buildRenderModel', {
        nodeId,
        versionId: version.id,
      }),
      renderModelOptions: { canEditSourceSelection, ...(displayImages ? { displayImages: true } : {}) },
    });
  }

  private buildDeckAssembleOptions(nodeId: string, projectId: string | null): DeckAssembleOptions {
    return {
      assetContext: {
        documentId: nodeId,
        ...(projectId ? { projectId } : {}),
      },
    };
  }

  private async resolvePresentationProjectId(nodeId: string): Promise<string | null> {
    return (await this.deps.workspaceService?.getPresentationProjectId?.(nodeId)) ?? null;
  }

  private createEngineContext(
    operation: Parameters<typeof createSlidesEngineExecutionContext>[0],
    scope: SlidesEngineExecutionScope = {}
  ) {
    return createSlidesEngineExecutionContext(operation, scope);
  }

  private assertNoPendingCodegenDraft(nodeId: string, operation: string): void {
    const draft = this.deps.draftRepo?.get(nodeId);
    if (draft) throw new PresentationUnresolvedDraftError(operation, draft.lastErrorKind);
  }

  private async resolveRenderModelDeckSpec(
    nodeId: string,
    version: Pick<SlidesEngineRenderModelSnapshot, 'id' | 'deckSource' | 'deckSpec'>,
  ): Promise<RenderModelDeckSpecResolution> {
    if (!version.deckSource?.trim()) {
      return {
        deckSpec: version.deckSpec,
        canEditSourceSelection: false,
      };
    }

    if (version.deckSpec.authoringIdentityVersion === 1) {
      const hasSourceSpan = deckSpecHasSourceSpan(version.deckSpec);
      // 空白页没有元素可以映射到源码。现行身份格式已经可用，重跑编译也不会补出位置。
      if (hasSourceSpan || version.deckSpec.slides.every(slide => slide.spec.elements.length === 0)) {
        return { deckSpec: version.deckSpec, canEditSourceSelection: hasSourceSpan };
      }
    }

    try {
      const cached = this.identityMaterialization;
      if (cached?.nodeId === nodeId && cached.revisionId === version.id && cached.source === version.deckSource) {
        return { deckSpec: cached.deckSpec, canEditSourceSelection: deckSpecHasSourceSpan(cached.deckSpec) };
      }
      const deckSpec = await this.deps.getCodegenDeckBuilder().buildDeckSpecFromSource({
        nodeId,
        source: version.deckSource,
        sourceContext: { theme: version.deckSpec.theme },
      });
      this.identityMaterialization = { nodeId, revisionId: version.id, source: version.deckSource, deckSpec };
      return {
        deckSpec,
        canEditSourceSelection: deckSpecHasSourceSpan(deckSpec),
      };
    } catch (error) {
      if (version.deckSpec.authoringIdentityVersion !== 1) throw error;
      new Logger('SlidesQuery').warn('slides.query.source_spans_failed', {
        nodeId,
        versionId: version.id,
        error,
      });
      return {
        deckSpec: version.deckSpec,
        canEditSourceSelection: false,
      };
    }
  }
}
