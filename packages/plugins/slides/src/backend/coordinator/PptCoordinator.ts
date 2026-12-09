import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { PresentationObjectTransferRuntime } from '../features/presentationManualEditing';
import type { SlidesInsertedObject, SlidesImportedImage } from '@plugin/slides/shared/authoringEditing';
import type { ViewReadRequest, ViewReadResponse } from '@plugin/slides/shared/presentationViewSnapshot';
/**
 * PptCoordinator
 *
 * PPT 生成总协调器：串联编译器、workspace、数据库
 */

import type {
  PresentationInspectionRequest,
  SlidesManualEditCommand,
  SlidesManualEditHistoryStatus,
  SlidesManualEditCommandResult,
  SlidesDocumentBuildState,
  SlidesSourceSliceTargetInput,
  SlidesSourceSlicesOutput,
  TemplateSpec,
  TemplateSummary,
} from '@plugin/slides/shared';
import type { PresentationInspectionResult } from '../features/presentationInspection';
import type { PresentationRevisionScope, PresentationHistoryRuntime } from '../features/presentationSourceHistory';
import type {
  DeckAssemblerPort,
  ExportedPresentationFile,
  GeneratePresentationOptions,
  GeneratePresentationResult,
  ImageSourceResolverPort,
  PresentationDraftRepositoryPort,
  PresentationRepositoryPort,
  PptxReaderPort,
  TemplateManagerPort,
  WorkspacePresentationPort,
} from './types.js';
import type { DeckPreview, PresentationInfo, PresentationRenderModel } from '@plugin/slides/shared';
import type {
  CodegenDeckBuilderFailureLogger,
  CodegenPresentationService,
} from '../codegen';
import { InProcessSlidesEngineExecutionAdapter } from '../engine/execution/InProcessSlidesEngineExecutionAdapter';
import { PptPresentationQueryService } from '../engine/coordinator/PptPresentationQueryService';
import { createSlidesEngineExecutionContext } from '../engine/types';
import type { SlidesEngineExecutionAdapter } from '../engine/types';
import { buildToolFeedbackPayloadAsync } from '@plugin/slides/backend-tools';
import { resolveDeckDirection } from '@plugin/slides/shared/designDirection';
import { resolveDeckReadingMode } from '@plugin/slides/shared/readingMode';
import { resolveDeckFontDeliveryTarget } from '@plugin/slides/shared/fontDelivery';
import { PresentationQueryRuntime } from './presentationQueryRuntime';
import {
  PresentationCodegenRuntime,
  type CodegenDeckBuilderFactory,
} from './presentationCodegenRuntime';
import {
  PresentationScreenshotRuntime,
  type PresentationScreenshotRequest,
  type PresentationScreenshotResult,
} from '../features/presentationScreenshot';
import {
  buildSourceLocationMap,
  PresentationInspectionRuntime,
  type TextBackdropRenderingDeps,
} from '../features/presentationInspection';
import type { PluginConversationFilePathResolverPort } from '@linnya/plugin-host-contract/backend/workspaceRuntime';
import type { ConversationAwarePresentationImageSourceResolver } from '../features/presentationImageOwnership';
import type { ConversationAwarePresentationSvgGraphicOwnerPort } from '../features/presentationSvgGraphicOwnership';
import type { PresentationBuildExecutionPort } from '../features/presentationBuildExecution';
import { commitExportArtifact } from '@plugin/backend/exportArtifact';
import { renderRasterPdfDocument } from '@plugin/backend/pdfDocumentRuntime';
import {
  PresentationExportRuntime,
  reportPresentationImageExportProgress,
  type PresentationExportRuntimePorts,
} from '../features/presentationExport';
import { PresentationPageRasterizationRuntime } from '../features/presentationPageRasterization';
import type { ManualEditHistoryStore, PresentationManualEditTracePort } from '../features/presentationManualEditing';
import { PresentationPptxArtifactRuntime } from '../features/presentationPptxArtifact';
import { PresentationLayoutRefreshRuntime } from '../features/presentationLayoutRefresh';
import type {
  PresentationExportRequest,
  PresentationExportResult,
} from '@plugin/slides/shared';

function isConversationAwareImageSourceResolver(
  resolver: ImageSourceResolverPort | undefined
): resolver is ConversationAwarePresentationImageSourceResolver {
  return (
    resolver !== undefined &&
    typeof Reflect.get(resolver, 'bindConversationFilePathResolver') === 'function'
  );
}

export interface PptCoordinatorRuntimeOptions {
  readonly importImage?: (documentId: string, bytes: Uint8Array) => Promise<SlidesImportedImage>;
  readonly manualEditHistoryStore?: ManualEditHistoryStore;
  readonly history?: PresentationHistoryRuntime;
  readonly revisionScope: PresentationRevisionScope;
  readonly engineAdapter?: SlidesEngineExecutionAdapter;
  readonly codegenDeckBuilderFactory?: CodegenDeckBuilderFactory;
  readonly codegenFailureLogger?: CodegenDeckBuilderFailureLogger;
  readonly svgGraphicRuntime?: ConversationAwarePresentationSvgGraphicOwnerPort;
  readonly commitExportArtifact?: PresentationExportRuntimePorts['commitArtifact'];
  readonly buildExecution: PresentationBuildExecutionPort;
  readonly manualEditTrace?: PresentationManualEditTracePort;
  /** inspect 画照片、图表上文字的底图；测试进程没有 Chromium，由 harness 换成“环境不能渲染”。 */
  readonly renderTextBackdropPixels?: TextBackdropRenderingDeps['renderPagePixels'];
}

export class PptCoordinator {
  private readonly objectTransfer: PresentationObjectTransferRuntime;
  readonly history?: PresentationHistoryRuntime;
  private readonly engine: SlidesEngineExecutionAdapter;
  private readonly codegenRuntime: PresentationCodegenRuntime;
  private readonly queryRuntime: PresentationQueryRuntime;
  private readonly screenshotRuntime: PresentationScreenshotRuntime;
  private readonly inspectionRuntime: PresentationInspectionRuntime;
  private readonly presentationExportRuntime: PresentationExportRuntime;
  private readonly svgGraphicRuntime?: ConversationAwarePresentationSvgGraphicOwnerPort;

  constructor(
    deckAssembler: DeckAssemblerPort,
    pptxReader: PptxReaderPort,
    private readonly templateManager: TemplateManagerPort,
    private readonly presentationRepo: PresentationRepositoryPort,
    private readonly workspaceService: WorkspacePresentationPort | undefined,
    private readonly imageSourceResolver: ImageSourceResolverPort | undefined,
    private readonly draftRepo: PresentationDraftRepositoryPort,
    runtimeOptions: PptCoordinatorRuntimeOptions
  ) {
    this.objectTransfer = new PresentationObjectTransferRuntime(presentationRepo, runtimeOptions.importImage);
    this.history = runtimeOptions.history;
    this.svgGraphicRuntime = runtimeOptions.svgGraphicRuntime;
    const presentationQueries = new PptPresentationQueryService(
      pptxReader,
      imageSourceResolver,
      runtimeOptions.svgGraphicRuntime,
    );
    this.engine =
      runtimeOptions.engineAdapter ??
      new InProcessSlidesEngineExecutionAdapter({
        deckAssembler,
        pptxReader,
        presentationQueries,
        logger: new Logger('SlidesEngine'),
      });
    this.codegenRuntime = new PresentationCodegenRuntime({
      revisionScope: runtimeOptions.revisionScope,
      historyStore: runtimeOptions.manualEditHistoryStore,
      restoreRevision: runtimeOptions.history?.commitDeferredRestore.bind(runtimeOptions.history),
      presentationRepo: this.presentationRepo,
      ...(this.workspaceService ? { workspaceService: this.workspaceService } : {}),
      draftRepo: this.draftRepo,
      imageSourceResolver,
      engine: this.engine,
      ...(runtimeOptions.codegenDeckBuilderFactory
        ? { codegenDeckBuilderFactory: runtimeOptions.codegenDeckBuilderFactory }
        : {}),
      ...(runtimeOptions.codegenFailureLogger
        ? { failureLogger: runtimeOptions.codegenFailureLogger }
        : {}),
      ...(runtimeOptions.svgGraphicRuntime
        ? { svgGraphicOwner: runtimeOptions.svgGraphicRuntime }
        : {}),
      buildExecution: runtimeOptions.buildExecution,
      ...(runtimeOptions.manualEditTrace ? { manualEditTrace: runtimeOptions.manualEditTrace } : {}),
    });
    const pptxArtifacts = new PresentationPptxArtifactRuntime({
      repository: this.presentationRepo,
      materialize: async source => {
        const projectId = await this.workspaceService?.getPresentationProjectId?.(source.nodeId) ?? null;
        return await this.engine.assembleDeck({
          deckSpec: source.deckSpec,
          assembleOptions: {
            assetContext: {
              documentId: source.nodeId,
              ...(projectId ? { projectId } : {}),
            },
          },
          context: createSlidesEngineExecutionContext('assembleDeck', {
            nodeId: source.nodeId,
            versionId: source.currentRevisionId,
            ...(projectId ? { projectId } : {}),
          }),
        });
      },
    });
    this.queryRuntime = new PresentationQueryRuntime({
      presentationRepo: this.presentationRepo,
      ...(this.workspaceService ? { workspaceService: this.workspaceService } : {}),
      draftRepo: this.draftRepo,
      engine: this.engine,
      getCodegenDeckBuilder: () => this.codegenRuntime.getDeckBuilder(),
      pptxArtifacts,
      layoutRefresh: new PresentationLayoutRefreshRuntime({
        repository: this.presentationRepo,
        buildDeckSpecFromSource: ({ nodeId, source, theme }) => this.codegenRuntime.getDeckBuilder().buildDeckSpecFromSource({
          nodeId,
          source,
          sourceContext: { theme },
        }),
      }),
    });
    const exportPageRasterization = new PresentationPageRasterizationRuntime();
    this.presentationExportRuntime = new PresentationExportRuntime({
      loadNativePptx: nodeId => this.queryRuntime.export(nodeId),
      loadRasterSource: async nodeId => {
        const snapshot = await this.queryRuntime.getRenderModelSnapshot(nodeId);
        return {
          renderModel: snapshot.renderModel,
          deckSpec: snapshot.version.deckSpec,
        };
      },
      rasterizePages: (request, options) => exportPageRasterization.render(request, options),
      reportImageProgress: reportPresentationImageExportProgress,
      renderRasterPdf: renderRasterPdfDocument,
      assembleDeck: async (nodeId, deckSpec) => {
        const projectId = await this.workspaceService?.getPresentationProjectId?.(nodeId) ?? null;
        return await this.engine.assembleDeck({
          deckSpec,
          assembleOptions: {
            assetContext: {
              documentId: nodeId,
              ...(projectId ? { projectId } : {}),
            },
          },
          context: createSlidesEngineExecutionContext('assembleDeck', {
            nodeId,
            ...(projectId ? { projectId } : {}),
          }),
        });
      },
      commitArtifact: runtimeOptions.commitExportArtifact ?? commitExportArtifact,
    });
    this.screenshotRuntime = new PresentationScreenshotRuntime({
      loadSource: async nodeId => {
        const snapshot = await this.queryRuntime.getRenderModelSnapshot(nodeId);
        return {
          identity: {
            presentationId: snapshot.renderModel.presentationId,
            title: snapshot.renderModel.title,
            versionId: snapshot.version.id,
            versionNumber: snapshot.version.versionNumber,
            sourceKind: snapshot.version.sourceKind,
          },
          renderModel: snapshot.renderModel,
        };
      },
    });
    const inspectionLogger = new Logger('SlidesInspection');
    const textBackdropRasterization = new PresentationPageRasterizationRuntime();
    this.inspectionRuntime = new PresentationInspectionRuntime({
      textBackdrops: {
        renderPagePixels: runtimeOptions.renderTextBackdropPixels
          ?? (request => textBackdropRasterization.renderPixels(request)),
        reportSkipped: event => inspectionLogger.warn('slides.inspect.text_backdrop_skipped', { ...event }),
      },
      loadSnapshot: async nodeId => {
        const snapshot = await this.queryRuntime.getRenderModelSnapshot(nodeId);
        return {
          versionId: snapshot.version.id,
          manualEditWarnings: snapshot.version.deckSpec.manualEditWarnings,
          renderModel: snapshot.renderModel,
          fontTarget: resolveDeckFontDeliveryTarget(
            snapshot.renderModel.sourceKind,
            snapshot.version.deckSpec.theme,
          ),
          direction: resolveDeckDirection(snapshot.renderModel.sourceKind, snapshot.version.deckSpec.theme),
          readingMode: resolveDeckReadingMode(snapshot.renderModel.sourceKind, snapshot.version.deckSpec.theme),
        };
      },
      loadSourceLocations: async renderModel => {
        if (renderModel.sourceKind !== 'generated') {
          return undefined;
        }
        try {
          const structure = await this.codegenRuntime.getPresentationService().structure({
            presentation_id: renderModel.presentationId,
          });
          return buildSourceLocationMap(structure);
        } catch (error) {
          if (readCodegenErrorCode(error) === 5) {
            return undefined;
          }
          throw error;
        }
      },
      buildFeedback: async (
        presentationId,
        versionId,
        renderModel,
        editableTargetsBySlide,
        options
      ) =>
        buildToolFeedbackPayloadAsync(
          presentationId,
          versionId,
          renderModel,
          editableTargetsBySlide,
          {
            includeHeuristics: options.includeHeuristics,
            sourceSpanUseCounts: options.sourceSpanUseCounts,
            ...(options.focus ? { focus: options.focus } : {}),
            ...(options.sourceLocations ? { sourceLocations: options.sourceLocations } : {}),
            ...(options.fontTarget ? { fontTarget: options.fontTarget } : {}),
            ...(options.direction ? { direction: options.direction } : {}),
            ...(options.readingMode ? { readingMode: options.readingMode } : {}),
            textBackdrops: options.textBackdrops,
            spatialAnalyzer: this.engine,
          }
        ),
    });
  }

  /**
   * IPC/document hook 可能先于 Agent 工具创建共享 coordinator；工具上下文
   * 到达时再绑定宿主 admission，避免重建 coordinator 丢失既有 read-state。
   */
  bindConversationFilePathResolver(resolver: PluginConversationFilePathResolverPort): void {
    if (isConversationAwareImageSourceResolver(this.imageSourceResolver)) {
      this.imageSourceResolver.bindConversationFilePathResolver(resolver);
    }
    this.svgGraphicRuntime?.bindConversationFilePathResolver(resolver);
  }

  /** 创建一份可立即预览/导出的空白 presentation（版本 1） */
  async createEmptyPresentation(
    options: GeneratePresentationOptions & { title?: string }
  ): Promise<GeneratePresentationResult> {
    return this.codegenRuntime.createEmptyPresentation(options);
  }

  /** 解析已有 PPTX 结构，并为元素回写稳定 elementId */
  async inspect(nodeId: string): Promise<PresentationInfo> {
    return this.queryRuntime.inspect(nodeId);
  }

  /** 导出 PPTX 文件 */
  async export(nodeId: string): Promise<ExportedPresentationFile> {
    return this.queryRuntime.export(nodeId);
  }

  /** 把派生 artifact 写入 renderer 已授权的一次性 Host 目标。 */
  async exportPresentation(
    request: PresentationExportRequest,
  ): Promise<PresentationExportResult> {
    return this.presentationExportRuntime.export(request);
  }

  /** 获取预览数据（正式 DeckPreview 模型） */
  async getPreview(nodeId: string): Promise<DeckPreview> {
    return this.queryRuntime.getPreview(nodeId);
  }

  /** 查询源码是否已有同版本可渲染物化；draft 是正常业务状态，不通过异常表达。 */
  async getDocumentBuildState(nodeId: string): Promise<SlidesDocumentBuildState> {
    return this.queryRuntime.getDocumentBuildState(nodeId);
  }

  readViewSnapshot(request: ViewReadRequest): Promise<ViewReadResponse> {
    return this.queryRuntime.readViewSnapshot(request);
  }

  /** 获取完整渲染模型（Konva 渲染层消费） */
  async getRenderModel(nodeId: string): Promise<PresentationRenderModel> {
    return this.queryRuntime.getRenderModel(nodeId);
  }

  /** 以同一版本快照生成可供 CLI / CI 消费的 PNG/JPEG 页面批次。 */
  async renderScreenshots(
    request: PresentationScreenshotRequest,
    options?: { readonly signal?: AbortSignal }
  ): Promise<PresentationScreenshotResult> {
    return this.screenshotRuntime.render(request, options);
  }

  /** 为工具与 CLI 生成同源结构检查或诊断事实。 */
  async inspectPresentation(
    request: PresentationInspectionRequest
  ): Promise<PresentationInspectionResult> {
    return this.inspectionRuntime.inspect(request);
  }

  /** 查询演示文稿的来源类型 */
  /** 本机最近新建文稿声明过的方向，由近到远；仓库不支持时为空。 */
  async listRecentDirectionUses(limit: number): Promise<readonly import('../persistence').PresentationDirectionUse[]> {
    return (await this.presentationRepo.listRecentDirectionUses?.(limit)) ?? [];
  }

  async getSourceKind(nodeId: string): Promise<import('./types.js').PresentationSourceKind> {
    return this.queryRuntime.getSourceKind(nodeId);
  }

  getCodegenPresentationService(): CodegenPresentationService {
    return this.codegenRuntime.getPresentationService();
  }

  async readSourceSlicesForAiEdit(input: {
    presentationId: string;
    conversationId: string;
    targets: SlidesSourceSliceTargetInput[];
  }): Promise<SlidesSourceSlicesOutput> {
    return this.codegenRuntime.readSourceSlicesForAiEdit(input);
  }

  copyObjects(input: { documentId: string; revisionId: string; targets: readonly { slideKey: string; editKey: string }[] }): Promise<readonly SlidesInsertedObject[]> {
    return this.objectTransfer.copyObjects(input);
  }

  importImage(documentId: string, bytes: Uint8Array): Promise<SlidesImportedImage> {
    return this.objectTransfer.importImage(documentId, bytes);
  }

  /** 提交一次基于明确 revision 快照的有限人工编辑。 */
  readManualEditHistory(documentId: string): Promise<SlidesManualEditHistoryStatus> {
    return this.codegenRuntime.readManualEditHistory(documentId);
  }

  async submitManualEdit(
    command: SlidesManualEditCommand,
    recordDocumentChange?: BackendPluginDocumentChangeRecorder,
  ): Promise<SlidesManualEditCommandResult> {
    return this.codegenRuntime.submitManualEdit(command, recordDocumentChange);
  }

  /** 导入模板 */
  async importTemplate(buffer: Buffer, name: string, description?: string): Promise<TemplateSpec> {
    return this.templateManager.importFromPptx(buffer, name, description);
  }

  /** 列出模板 */
  async listTemplates(): Promise<TemplateSummary[]> {
    return this.presentationRepo.listTemplates();
  }

  /** 获取模板主题（工具/编排层使用） */
  async getTemplateTheme(templateId: string) {
    return this.templateManager.getTheme(templateId);
  }

  /** 获取模板完整记录（工具/编排层使用） */
  async getTemplate(templateId: string) {
    if (!this.templateManager.getTemplate) {
      throw new Error('Template manager does not support getTemplate.');
    }
    return this.templateManager.getTemplate(templateId);
  }
}

function readCodegenErrorCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('errorCode' in error)) {
    return null;
  }
  const errorCode = Reflect.get(error, 'errorCode');
  return typeof errorCode === 'number' ? errorCode : null;
}
