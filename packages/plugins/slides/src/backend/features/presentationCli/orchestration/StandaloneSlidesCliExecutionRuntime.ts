import { PresentationNotFoundError } from '../../../persistence/definitions/presentationRepository';
import type { Database } from 'better-sqlite3';
import {
  createDocumentImageAssetRuntime,
  type PluginDocumentAssetStorageRoot,
} from '@plugin/backend/documentImageAsset';
import { createDocumentSvgAssetRuntime } from '@plugin/backend/documentSvgAsset';
import { SlideMarkerIndex } from '@plugin/slides/shared/documentSource/slideMarkerIndex';
import { resolveDeckDirection } from '@plugin/slides/shared/designDirection';
import { resolveDeckReadingMode } from '@plugin/slides/shared/readingMode';
import { resolveDeckFontDeliveryTarget } from '@plugin/slides/shared/fontDelivery';
import type {
  PresentationInspectionRequest,
} from '@plugin/slides/shared/presentationInspection';
import type { PresentationInspectionResult } from '../../presentationInspection';
import type { PresentationRenderModel } from '@plugin/slides/shared/renderModel';
import type { SlidesEngineGeneratedRenderModelSnapshot } from '../../../engine/types';
import { GeneratedPresentationRenderModelBuilder } from '../../../engine/coordinator/GeneratedPresentationRenderModelBuilder';
import { deckSpecHasSourceSpan } from '../../../engine/coordinator/deckSpecSourceSpans';
import { SpatialAnalyzer } from '../../../engine/quality/SpatialAnalyzer';
import {
  createReadOnlyPresentationImageSourceResolver,
  PresentationImageBindingReader,
} from '../../presentationImageOwnership';
import { createReadOnlyPresentationSvgGraphicAssetResolver } from '../../presentationSvgGraphicOwnership/assetReader';
import { buildToolFeedbackPayloadAsync } from '../../../tools/inspectFeedback/feedbackPayload';
import {
  PresentationInspectionRuntime,
  buildSourceLocationMap,
} from '../../presentationInspection';
import { PresentationPageRasterizationRuntime } from '../../presentationPageRasterization';
import {
  PresentationScreenshotRuntime,
  type PresentationScreenshotRequest,
  type PresentationScreenshotResult,
} from '../../presentationScreenshot';
import type { SlidesCliExecutionPort } from '../definitions/slidesCli';
import { unresolvedDraftCliError } from '../functions/toSlidesCliError';
import {
  StandalonePresentationSnapshotReader,
  type StandalonePresentationSnapshot,
} from '../infrastructure/StandalonePresentationSnapshotReader';

/**
 * 独立 CLI 的运行诊断出口：stdout 只留命令结果，诊断由 electronMain 写成 stderr 上的 JSON 行。
 * 不用 workspaceRuntime 的 Logger：那会把完整 workspace runtime 卷进 CLI 制品（见 verify-cli-bundle）。
 */
export type StandaloneSlidesCliDiagnosticReporter = (event: string, details: Readonly<Record<string, unknown>>) => void;

export class StandaloneSlidesCliExecutionRuntime implements SlidesCliExecutionPort {
  private readonly snapshotReader: StandalonePresentationSnapshotReader;
  private readonly renderModelBuilder: GeneratedPresentationRenderModelBuilder;
  private readonly spatialAnalyzer = new SpatialAnalyzer();
  private readonly screenshotRuntime: PresentationScreenshotRuntime;
  private readonly textBackdropRasterization = new PresentationPageRasterizationRuntime();

  /**
   * @param assetStorage 显式 `--database` 时这个库所在的数据目录，图片与 SVG 从这里读；
   *   省略时库和数据目录都来自当前运行域，本来就是同一套。
   */
  constructor(
    db: Database,
    private readonly reportDiagnostic: StandaloneSlidesCliDiagnosticReporter,
    assetStorage?: PluginDocumentAssetStorageRoot,
  ) {
    this.snapshotReader = new StandalonePresentationSnapshotReader(db);
    this.renderModelBuilder = new GeneratedPresentationRenderModelBuilder(
      createReadOnlyPresentationImageSourceResolver({
        bindingReader: new PresentationImageBindingReader(db),
        documentImageAssets: createDocumentImageAssetRuntime(db, assetStorage),
      }),
      createReadOnlyPresentationSvgGraphicAssetResolver({
        documentSvgAssets: createDocumentSvgAssetRuntime(db, assetStorage),
      }),
    );
    this.screenshotRuntime = new PresentationScreenshotRuntime({
      loadSource: async presentationId => {
        const snapshot = await this.loadRenderModelSnapshot(presentationId);
        return {
          identity: {
            presentationId,
            title: snapshot.version.title,
            versionId: snapshot.version.id,
            versionNumber: snapshot.version.versionNumber,
            sourceKind: snapshot.version.sourceKind,
          },
          renderModel: snapshot.renderModel,
        };
      },
    });
  }

  renderScreenshots(
    request: PresentationScreenshotRequest,
    options?: { readonly signal?: AbortSignal }
  ): Promise<PresentationScreenshotResult> {
    return this.screenshotRuntime.render(request, options);
  }

  async inspectPresentation(
    request: PresentationInspectionRequest
  ): Promise<PresentationInspectionResult> {
    const snapshot = await this.requireSnapshot(request.presentationId, 'inspect');
    const renderModel = await this.buildRenderModel(snapshot);
    const inspectionRuntime = new PresentationInspectionRuntime({
      textBackdrops: {
        renderPagePixels: pixelsRequest => this.textBackdropRasterization.renderPixels(pixelsRequest),
        reportSkipped: event => this.reportDiagnostic('slides.inspect.text_backdrop_skipped', { ...event }),
      },
      loadSnapshot: async () => ({
        versionId: snapshot.document.currentRevisionId,
        manualEditWarnings: snapshot.document.deckSpec.manualEditWarnings,
        renderModel,
        fontTarget: resolveDeckFontDeliveryTarget(renderModel.sourceKind, snapshot.document.deckSpec.theme),
        direction: resolveDeckDirection(renderModel.sourceKind, snapshot.document.deckSpec.theme),
        readingMode: resolveDeckReadingMode(renderModel.sourceKind, snapshot.document.deckSpec.theme),
      }),
      loadSourceLocations: async () =>
        buildSourceLocationMap({
          slides: SlideMarkerIndex.build(snapshot.document.deckSource).listSlides(),
        }),
      buildFeedback: async (
        presentationId,
        versionId,
        selectedRenderModel,
        editableTargetsBySlide,
        options
      ) =>
        buildToolFeedbackPayloadAsync(
          presentationId,
          versionId,
          selectedRenderModel,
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
            spatialAnalyzer: {
              analyzeSpatial: async ({ slideNodes }) =>
                this.spatialAnalyzer.analyze([...slideNodes]),
            },
          }
        ),
    });
    return inspectionRuntime.inspect(request);
  }

  private async loadRenderModelSnapshot(presentationId: string): Promise<{
    readonly version: SlidesEngineGeneratedRenderModelSnapshot;
    readonly renderModel: PresentationRenderModel;
  }> {
    const snapshot = await this.requireSnapshot(presentationId, 'render model');
    const version = toEngineVersion(snapshot);
    return {
      version,
      renderModel: await this.buildRenderModel(snapshot),
    };
  }

  private async buildRenderModel(
    snapshot: StandalonePresentationSnapshot
  ): Promise<PresentationRenderModel> {
    const version = toEngineVersion(snapshot);
    return this.renderModelBuilder.build(
      snapshot.document.nodeId,
      version,
      {
        assetContext: {
          documentId: snapshot.document.nodeId,
          ...(snapshot.projectId ? { projectId: snapshot.projectId } : {}),
        },
      },
      { canEditSourceSelection: deckSpecHasSourceSpan(snapshot.document.deckSpec), prepareEditingMeasurements: false }
    );
  }

  private async requireSnapshot(
    presentationId: string,
    operation: string
  ): Promise<StandalonePresentationSnapshot> {
    const snapshot = this.snapshotReader.read(presentationId);
    if (!snapshot) {
      throw new PresentationNotFoundError(presentationId);
    }
    if (snapshot.hasCurrentDraft) {
      throw unresolvedDraftCliError(operation, snapshot.currentDraft?.lastErrorKind);
    }
    return snapshot;
  }
}

function toEngineVersion(snapshot: StandalonePresentationSnapshot): SlidesEngineGeneratedRenderModelSnapshot {
  const { document } = snapshot;
  return {
    id: document.currentRevisionId,
    nodeId: document.nodeId,
    versionNumber: document.currentRevision,
    deckSpec: document.deckSpec,
    sourceKind: 'generated',
    deckSource: document.deckSource,
    title: document.title,
  };
}
