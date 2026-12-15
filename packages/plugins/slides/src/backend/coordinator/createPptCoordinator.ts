/**
 * @file createPptCoordinator.ts
 * @description Slides coordinator 装配工厂（阶段 5BA：已从 host application 迁入包内）。
 *
 * 中文说明：
 * - 这里负责把 engine（compiler/reader/template）、persistence（repository）、
 *   workspace 节点能力与图片来源解析器装配成 `PptCoordinator`；
 * - workspace 节点操作与日志通过 `@plugin/backend/workspaceRuntime` 窄门面消费；
 * - conversation 图片路径通过 host 注入的窄 port 解析；Markdown 私有媒体不在这里
 *   猜测或提升为跨文档 asset。
 */

import type { Database } from 'better-sqlite3';
import { executeSandboxProfile } from '@plugin/backend/sandboxRuntime';
import { releaseDocumentAssetOwnership } from '@plugin/backend/documentAssetOwnership';
import { CodegenDeckBuilder } from '../codegen/CodegenDeckBuilder';
import { PresentationHistoryRepository, PresentationHistoryRuntime, PresentationRevisionScope, observeRevisionImageBindings, observeRevisionSvgBindings } from '../features/presentationSourceHistory';
import {
  createDocumentImageAssetRuntime,
  type PluginDocumentImageAssetRuntimePort,
} from '@plugin/backend/documentImageAsset';
import {
  createDocumentSvgAssetRuntime,
  type PluginDocumentSvgAssetRuntimePort,
} from '@plugin/backend/documentSvgAsset';
import {
  Logger,
  createWorkspaceService,
  publishWorkspaceDocumentUpdated,
} from '@plugin/backend/workspaceRuntime';
import { PptPresentationQueryService } from '../engine/coordinator/PptPresentationQueryService';
import { PptxReader } from '../engine/parser/PptxReader';
import { TemplateManager } from '../engine/template/TemplateManager';
import type { SvgGraphicFallbackRasterizerPort } from '../engine/types';
import type { BrushArtworkGeneratorPort } from '../engine/brushArtwork';
import {
  PresentationDraftRepository,
  PresentationNotFoundError,
  PresentationRepository,
} from '../persistence';
import {
  createPresentationImageSourceResolver,
  createReadOnlyPresentationImageSourceResolver,
  PresentationImageBindingRepository,
} from '../features/presentationImageOwnership';
import {
  createPresentationSvgGraphicOwner,
  createReadOnlyPresentationSvgGraphicOwner,
  createReadOnlyPresentationSvgGraphicAssetResolver,
  PresentationSvgGraphicBindingRepository,
} from '../features/presentationSvgGraphicOwnership';
import { createPresentationSvgGraphicFallbackRasterizer } from '../features/presentationSvgGraphicFallback';
import { PptCoordinator } from './PptCoordinator';
import type { TextBackdropRenderingDeps } from '../features/presentationInspection';
import type { PluginConversationFilePathResolverPort } from '@linnya/plugin-host-contract/backend/workspaceRuntime';
import type { PresentationBuildExecutionPort } from '../features/presentationBuildExecution';
import { createPresentationBuildDeckAssembler } from '../features/presentationBuildExecution/orchestration/createPresentationBuildDeckAssembler';
import { ManualEditHistoryStore, retainedManualEditHistoryVersions, createPresentationManualEditTraceLogger } from '../features/presentationManualEditing';

export function createPptCoordinator(
  db: Database,
  options: {
    readonly conversationFilePathResolver?: PluginConversationFilePathResolverPort;
    readonly documentImageAssetRuntime?: PluginDocumentImageAssetRuntimePort;
    readonly documentSvgAssetRuntime?: PluginDocumentSvgAssetRuntimePort;
    readonly svgGraphicFallbackRasterizer?: SvgGraphicFallbackRasterizerPort;
    readonly brushArtworkGenerator?: BrushArtworkGeneratorPort;
    readonly buildExecution: PresentationBuildExecutionPort;
    readonly renderTextBackdropPixels?: TextBackdropRenderingDeps['renderPagePixels'];
  }
): PptCoordinator {
  const deckAssemblerLogger = new Logger('DeckAssembler');
  const codegenFailureLogger = new Logger('SlidesCodegen');
  const manualEditTraceLogger = createPresentationManualEditTraceLogger(
    new Logger('SlidesManualEditTrace'),
  );
  const workspaceService = createWorkspaceService(db);
  const revisionScope = new PresentationRevisionScope();
  const manualEditHistoryStore = new ManualEditHistoryStore();
  const historyRepository = new PresentationHistoryRepository(db);
  let history: PresentationHistoryRuntime;
  const presentationRepo = new PresentationRepository(db, {
    publishDocumentUpdated: publishWorkspaceDocumentUpdated,
    recordRevisionContext: (nodeId, revisionId) => historyRepository.recordContext(revisionId, revisionScope.readSourceTheme(), revisionScope.read(nodeId)),
    inheritRevisionContext: (baseRevisionId, revisionId) => historyRepository.inheritContext(baseRevisionId, revisionId),
    requestHistoryMaintenance: nodeId => history.requestMaintenance(nodeId),
  });
  const presentationDraftRepo = new PresentationDraftRepository(db);
  const imageBindings = observeRevisionImageBindings(new PresentationImageBindingRepository(db), revisionScope);
  const svgBindings = observeRevisionSvgBindings(new PresentationSvgGraphicBindingRepository(db), revisionScope);
  const imageAssets = options.documentImageAssetRuntime ?? createDocumentImageAssetRuntime(db);
  const svgAssets = options.documentSvgAssetRuntime ?? createDocumentSvgAssetRuntime(db);
  const imageSourceResolver = createPresentationImageSourceResolver({
    bindingRepository: imageBindings,
    documentImageAssets: imageAssets,
    failureLogger: codegenFailureLogger,
    ...(options.brushArtworkGenerator
      ? { brushArtworkGenerator: options.brushArtworkGenerator }
      : {}),
    ...(options.conversationFilePathResolver
      ? { conversationFilePathResolver: options.conversationFilePathResolver }
      : {}),
  });
  const svgGraphicRuntime = createPresentationSvgGraphicOwner({
    bindingRepository: svgBindings,
    documentSvgAssets: svgAssets,
    ...(options.conversationFilePathResolver
      ? { conversationFilePathResolver: options.conversationFilePathResolver }
      : {}),
  });
  const deckAssembler = createPresentationBuildDeckAssembler({
    execution: options.buildExecution,
    imageSourceResolver,
    logger: deckAssemblerLogger,
    svgGraphicAssetResolver: svgGraphicRuntime,
    svgGraphicFallbackRasterizer: options.svgGraphicFallbackRasterizer
      ?? createPresentationSvgGraphicFallbackRasterizer(),
  });
  const pptxReader = new PptxReader();
  const templateManager = new TemplateManager(pptxReader, presentationRepo);

  const historicalImages = createReadOnlyPresentationImageSourceResolver({ bindingReader: imageBindings, documentImageAssets: imageAssets });
  const historicalSvgOwner = createReadOnlyPresentationSvgGraphicOwner({ bindingRepository: svgBindings, documentSvgAssets: svgAssets });
  const historicalSvgReader = createReadOnlyPresentationSvgGraphicAssetResolver({ documentSvgAssets: svgAssets });
  const historicalAssembler = createPresentationBuildDeckAssembler({
    execution: options.buildExecution, imageSourceResolver: historicalImages, svgGraphicAssetResolver: historicalSvgReader,
    svgGraphicFallbackRasterizer: options.svgGraphicFallbackRasterizer ?? createPresentationSvgGraphicFallbackRasterizer(),
  });
  const historicalBuilder = new CodegenDeckBuilder({
    recordSourceTheme: theme => revisionScope.recordSourceTheme(theme),
    presentationRepo, engine: { assembleDeck: request => historicalAssembler.assemble(request.deckSpec, request.assembleOptions) },
    sandbox: { execute: executeSandboxProfile }, buildExecution: options.buildExecution, svgGraphicOwner: historicalSvgOwner,
  });
  const historicalQueries = new PptPresentationQueryService(pptxReader, historicalImages, historicalSvgReader);
  history = new PresentationHistoryRuntime({
    requiredVersions: (documentId, currentRevisionId) => retainedManualEditHistoryVersions(manualEditHistoryStore.read(documentId), currentRevisionId),
    history: historyRepository, documents: presentationRepo, scope: revisionScope,
    compile: input => historicalBuilder.buildHistoricalDeckSpec(input),
    render: (documentId, version, deckSpec) => historicalQueries.getRenderModel(documentId, {
      id: version.versionId, nodeId: documentId, versionNumber: version.order, deckSpec,
      title: deckSpec.title, sourceKind: 'generated',
    }, { assetContext: { documentId } }),
    assemble: (documentId, deck) => historicalAssembler.assemble(deck, { assetContext: { documentId } }),
    release: (documentId, assetIds) => releaseDocumentAssetOwnership({ database: db, documentId, assetIds }),
    reportFailure: (documentId, error) => codegenFailureLogger.error('slides.history.maintenance_failed', { documentId, error: error instanceof Error ? error.message : String(error) }),
  });

  return new PptCoordinator(
    deckAssembler,
    pptxReader,
    templateManager,
    presentationRepo,
    {
      async createPresentationNode(options) {
        const node = workspaceService.createNode({
          type: 'presentation',
          name: options.title,
          projectId: options.projectId,
          parentId: options.parentId ?? null,
        });
        return node.id;
      },
      async deletePresentationNode(nodeId) {
        workspaceService.deleteNode(nodeId);
      },
      async getPresentationProjectId(nodeId) {
        return workspaceService.getNode(nodeId)?.project_id ?? null;
      },
    },
    imageSourceResolver,
    presentationDraftRepo,
    {
      importImage: (documentId, bytes) => revisionScope.run(documentId, async () => {
        if (!await presentationRepo.getPresentation(documentId)) throw new PresentationNotFoundError(documentId);
        const asset = await imageAssets.adoptImageBytes({ documentId, bytes, usageHint: 'slides:image' });
        imageBindings.bind({ presentationId: documentId, sourceIdentity: `document_asset:${asset.assetId}`, assetId: asset.assetId });
        return { assetId: asset.assetId, width: asset.width, height: asset.height };
      }),
      codegenFailureLogger,
      manualEditHistoryStore,
      revisionScope,
      history,
      svgGraphicRuntime,
      buildExecution: options.buildExecution,
      manualEditTrace: manualEditTraceLogger,
      ...(options.renderTextBackdropPixels ? { renderTextBackdropPixels: options.renderTextBackdropPixels } : {}),
    }
  );
}
