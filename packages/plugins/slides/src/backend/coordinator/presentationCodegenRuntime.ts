import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type {
  DeckSpec,
  SlidesManualEditCommand,
  SlidesManualEditHistoryStatus,
  SlidesManualEditCommandResult,
  SlidesSourceSliceTargetInput,
  SlidesSourceSlicesOutput,
} from '@plugin/slides/shared';
import type { ImageSourceResolverPort, SlidesEngineExecutionAdapter } from '@plugin/slides/backend-engine-core';
import { executeSandboxProfile } from '@plugin/backend/sandboxRuntime';
import { CodegenDeckBuilder } from '../codegen/CodegenDeckBuilder';
import { CodegenPresentationService } from '../codegen/CodegenPresentationService';
import { createBlankPresentationSource } from '../codegen/createBlankPresentationSource';
import { DeckReadStateRegistry } from '../codegen/DeckReadStateRegistry';
import { InitialPresentationDraftCreator } from '../codegen/InitialPresentationDraftCreator';
import type {
  CodegenDeckBuilderFailureLogger,
  CodegenDeckBuildInput,
  CodegenDeckBuildResult,
  CodegenDeckCreateInput,
  CodegenDeckCreateResult,
  CodegenManualEditCommitResult,
  CodegenProjectedDeckBuildInput,
} from '../codegen/definitions/codegenDeckBuilder';
import type { PresentationRevisionScope, PresentationHistoryRuntime } from '../features/presentationSourceHistory';
import type {
  GeneratePresentationOptions,
  GeneratePresentationResult,
  PresentationDraftRepositoryPort,
  PresentationRepositoryPort,
  WorkspacePresentationPort,
} from './types.js';
import type { PresentationSvgGraphicOwnerPort } from '../features/presentationSvgGraphicOwnership';
import type { PresentationBuildExecutionPort } from '../features/presentationBuildExecution';
import {
  PresentationManualEditingRuntime,
  type ManualEditHistoryStore,
  type PresentationManualEditTracePort,
} from '../features/presentationManualEditing';

export interface CodegenDeckBuilderPort {
  buildNewPresentation(input: CodegenDeckCreateInput): Promise<CodegenDeckCreateResult>;
  buildFromSource(input: CodegenDeckBuildInput): Promise<CodegenDeckBuildResult>;
  commitManualEditFromSource(
    input: CodegenDeckBuildInput,
  ): Promise<CodegenManualEditCommitResult>;
  commitManualEditFromProjectedDeckSpec(
    input: CodegenProjectedDeckBuildInput,
  ): Promise<CodegenManualEditCommitResult>;
  buildDeckSpecFromSource(input: CodegenDeckBuildInput): Promise<DeckSpec>;
}

export type CodegenDeckBuilderFactory = () => CodegenDeckBuilderPort;

export interface PresentationCodegenRuntimeDeps {
  readonly imageSourceResolver?: ImageSourceResolverPort;
  readonly historyStore?: ManualEditHistoryStore;
  readonly restoreRevision?: PresentationHistoryRuntime['commitDeferredRestore'];
  readonly revisionScope: PresentationRevisionScope;
  readonly presentationRepo: PresentationRepositoryPort;
  readonly workspaceService?: WorkspacePresentationPort;
  readonly draftRepo: PresentationDraftRepositoryPort;
  readonly engine: SlidesEngineExecutionAdapter;
  readonly codegenDeckBuilderFactory?: CodegenDeckBuilderFactory;
  readonly failureLogger?: CodegenDeckBuilderFailureLogger;
  readonly svgGraphicOwner?: PresentationSvgGraphicOwnerPort;
  readonly buildExecution: PresentationBuildExecutionPort;
  readonly manualEditTrace?: PresentationManualEditTracePort;
}

/**
 * deck.js/source-first 演示文稿运行时。
 *
 * 中文说明：这里集中 CodegenPresentationService、DeckReadStateRegistry 与
 * CodegenDeckBuilder 的 lazy 生命周期，避免 PptCoordinator 同时管理
 * 传统 mutation 与 source 编辑两套状态。
 */
export class PresentationCodegenRuntime {
  private readonly deckReadStateRegistry = new DeckReadStateRegistry();
  private codegenPresentationService?: CodegenPresentationService;
  private codegenDeckBuilder?: CodegenDeckBuilderPort;
  private rawCodegenDeckBuilder?: CodegenDeckBuilderPort;
  private manualEditingRuntime?: PresentationManualEditingRuntime;

  constructor(private readonly deps: PresentationCodegenRuntimeDeps) {}

  getPresentationService(): CodegenPresentationService {
    if (!this.codegenPresentationService) {
      const initialDraftCreator = this.createInitialDraftCreator();
      this.codegenPresentationService = new CodegenPresentationService({
        presentationRepo: this.deps.presentationRepo,
        builder: this.getDeckBuilder(),
        ...(this.deps.draftRepo ? { draftRepo: this.deps.draftRepo } : {}),
        ...(initialDraftCreator ? { initialDraftCreator } : {}),
        readStateRegistry: this.deckReadStateRegistry,
        buildExecution: this.deps.buildExecution,
      });
    }

    return this.codegenPresentationService;
  }

  getDeckBuilder(): CodegenDeckBuilderPort {
    if (!this.codegenDeckBuilder) {
      const builder = this.getRawDeckBuilder();
      const scope = this.deps.revisionScope;
      this.codegenDeckBuilder = {
        buildNewPresentation: input => scope.run(`create:${crypto.randomUUID()}`, () => builder.buildNewPresentation(input)),
        buildFromSource: input => scope.run(input.nodeId, () => builder.buildFromSource(input)),
        commitManualEditFromSource: input => scope.run(
          input.nodeId,
          () => builder.commitManualEditFromSource(input),
        ),
        commitManualEditFromProjectedDeckSpec: input => scope.run(
          input.nodeId,
          () => builder.commitManualEditFromProjectedDeckSpec(input),
        ),
        buildDeckSpecFromSource: input => scope.run(input.nodeId, () => builder.buildDeckSpecFromSource(input)),
      };
    }
    return this.codegenDeckBuilder;
  }

  submitManualEdit(
    command: SlidesManualEditCommand,
    recordDocumentChange?: BackendPluginDocumentChangeRecorder,
  ): Promise<SlidesManualEditCommandResult> {
    return this.getManualEditingRuntime().submit(command, recordDocumentChange);
  }

  readManualEditHistory(documentId: string): Promise<SlidesManualEditHistoryStatus> {
    return this.getManualEditingRuntime().readHistoryStatus(documentId);
  }

  private getManualEditingRuntime(): PresentationManualEditingRuntime {
    if (!this.manualEditingRuntime) {
      this.manualEditingRuntime = new PresentationManualEditingRuntime({
        presentationRepo: this.deps.presentationRepo, builder: this.getDeckBuilder(),
        draftRepo: this.deps.draftRepo, trace: this.deps.manualEditTrace,
        revisionScope: this.deps.revisionScope, historyStore: this.deps.historyStore,
        restoreRevision: this.deps.restoreRevision,
      });
    }
    return this.manualEditingRuntime;
  }

  async readSourceSlicesForAiEdit(input: {
    presentationId: string;
    conversationId: string;
    targets: SlidesSourceSliceTargetInput[];
  }): Promise<SlidesSourceSlicesOutput> {
    return this.getPresentationService().readSourceSlices(
      {
        presentation_id: input.presentationId,
        targets: input.targets,
      },
      { conversationId: input.conversationId },
    );
  }

  async createEmptyPresentation(
    options: GeneratePresentationOptions & { readonly title?: string },
  ): Promise<GeneratePresentationResult> {
    const title = options.title?.trim() || '未命名演示文稿';
    const source = createBlankPresentationSource(title);
    const result = await this.getDeckBuilder().buildNewPresentation({
      source,
      projectId: options.projectId,
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
      ...(options.parentId ? { parentId: options.parentId } : {}),
      ...(options.authorId ? { authorId: options.authorId } : {}),
      ...(options.recordDocumentChange ? { recordDocumentChange: options.recordDocumentChange } : {}),
    });
    return { nodeId: result.nodeId, versionId: result.versionId };
  }

  private createCodegenDeckBuilder(): CodegenDeckBuilderPort {
    return new CodegenDeckBuilder({
      imageSourceResolver: this.deps.imageSourceResolver,
      recordSourceTheme: theme => this.deps.revisionScope.recordSourceTheme(theme),
      presentationRepo: this.deps.presentationRepo,
      engine: this.deps.engine,
      sandbox: {
        execute: (request) => executeSandboxProfile(request),
      },
      buildExecution: this.deps.buildExecution,
      ...(this.deps.workspaceService ? { workspaceService: this.deps.workspaceService } : {}),
      ...(this.deps.failureLogger ? { failureLogger: this.deps.failureLogger } : {}),
      ...(this.deps.svgGraphicOwner ? { svgGraphicOwner: this.deps.svgGraphicOwner } : {}),
    });
  }

  private getRawDeckBuilder(): CodegenDeckBuilderPort {
    if (!this.rawCodegenDeckBuilder) {
      this.rawCodegenDeckBuilder = this.deps.codegenDeckBuilderFactory?.()
        ?? this.createCodegenDeckBuilder();
    }
    return this.rawCodegenDeckBuilder;
  }

  private createInitialDraftCreator(): InitialPresentationDraftCreator | undefined {
    const draftRepo = this.deps.draftRepo;
    const workspaceService = this.deps.workspaceService;
    const deletePresentationNode = workspaceService?.deletePresentationNode;
    const discardCreatedPresentation = this.deps.presentationRepo.discardCreatedPresentation;
    if (
      !draftRepo ||
      !workspaceService ||
      !deletePresentationNode ||
      !discardCreatedPresentation
    ) {
      return undefined;
    }

    return new InitialPresentationDraftCreator({
      builder: this.getDeckBuilder(),
      presentationRepo: this.deps.presentationRepo,
      draftRepo,
      deletePresentationNode: nodeId => deletePresentationNode.call(workspaceService, nodeId),
      discardPresentationShell: nodeId =>
        discardCreatedPresentation.call(this.deps.presentationRepo, nodeId),
    });
  }
}
