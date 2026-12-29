import { prepareFlowMeasurements } from './compose/prepareFlowMeasurements';
import type { FlowMeasurements } from './definitions/flowMeasurements';
import { resolveImageSources } from '../engine/assets/imageSourceResolver';
import { materializeIntrinsicTextBoxes } from '../engine/text/materializeIntrinsicTextBoxes';
import { randomUUID } from 'node:crypto';
import { isFlexComposeInput, MathFormulaError, SlideMarkerIndex, type DeckSpec } from '@plugin/slides/shared';
import { DECK_LAYOUT_VERSION } from '@plugin/slides/shared/deckSpec';
import { resolveManualEditTargets } from './compose/flex-layout/resolveManualEditTargets.js';
import { compareManualEditRecords } from './compareManualEditRecords.js';
import {
  createSlidesEngineExecutionContext,
  type DeckAssembleOptions,
  type SlidesEngineExecutionScope,
} from '../engine/types';
import { SvgGraphicMaterializationError } from '../engine/svgGraphic/definitions/svgGraphicMaterializationError';
import type { SandboxExecutionResult, SandboxJsonObject } from '@plugin/backend/sandboxRuntime';
import type { PresentationRepositoryPort } from '../persistence';
import {
  PresentationBuildExecutionError,
  PresentationFormulaBuildExecutionError,
  type PresentationComposeExecutionPort,
} from '../features/presentationBuildExecution/definitions/presentationBuildExecution';
import {
  PresentationDraftConflictError,
  PresentationManualEditCommandConflictError,
  PresentationStaleBaseError,
  PresentationStaleSourceError,
} from '../persistence';
import {
  createPresentationBuildFailure,
  PresentationBuildFailureError,
  projectInternalError,
  type PresentationBuildFailureCode,
} from '../features/presentationBuildFailure';
import { readPptComposeRawPayload } from '../sandbox';
import {
  buildDeckSpecFromDirectInput,
  readCompiledDirectComposeInput,
  type DirectComposeInput,
} from './compose/presentationComposeInput.js';
import {
  directComposeInputHasSvgGraphic,
  ownSvgGraphicSources,
} from './compose/ownSvgGraphicSources.js';
import {
  buildDeckDesignAnchor,
  serializeDeckDesignAnchor,
} from './compose/flex-layout/index.js';
import type { ParseWarning } from './compose/inputParsers/parseContext.js';
import { readThemeSpecInput } from './compose/inputParsers/styleParsers.js';
import {
  mapParseWarningsToCodegenDiagnostics,
  mergeCodegenDiagnostics,
  validateLayoutTrace,
  type CodegenDiagnostic,
} from './writeDiagnostics';
import type {
  CodegenDeckBuildInput,
  CodegenDeckBuildResult,
  CodegenDeckBuilderDeps,
  CodegenDeckCreateInput,
  CodegenDeckCreateResult,
  CodegenDeckExpectedBase,
  CodegenManualEditCommitResult,
  CodegenProjectedDeckBuildInput,
  CodegenProjectedDeckBuildResult,
} from './definitions/codegenDeckBuilder.js';

interface CompiledDeckSource {
  readonly flexPayload?: SandboxJsonObject;
  readonly input: DirectComposeInput;
  readonly createSlideCallCount: number;
  readonly diagnostics: readonly CodegenDiagnostic[];
  readonly parseWarnings: string[];
}

const CODEGEN_SOURCE_CAPABILITY_BYTES = 256 * 1024;

export class CodegenDeckBuilder {
  constructor(private readonly deps: CodegenDeckBuilderDeps) {}

  async buildNewPresentation(input: CodegenDeckCreateInput): Promise<CodegenDeckCreateResult> {
    if (!this.deps.workspaceService?.createPresentationNode) {
      failBuild(
        'slides.environment.workspace_unavailable',
        'Workspace service is required to create presentation documents.'
      );
    }

    const source = this.readNonEmptySource(input.source);
    const compiled = await this.compileAuthoringInputFromSource(source);
    let nodeId: string | undefined;

    try {
      try {
        nodeId = await this.deps.workspaceService.createPresentationNode({
          projectId: input.projectId,
          ...(input.parentId ? { parentId: input.parentId } : {}),
          ...(input.authorId ? { authorId: input.authorId } : {}),
          title: compiled.input.title,
        });
      } catch {
        failBuild(
          'slides.environment.workspace_unavailable',
          'Workspace could not create the presentation document.'
        );
      }
      const deckSpec = await this.buildOwnedDeckSpec(compiled, {
        documentId: nodeId,
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      });
      const pptxBuffer = await this.assembleDeckSpec(
        deckSpec,
        this.buildDeckAssembleOptions(nodeId, input.projectId, input.conversationId),
        { nodeId, projectId: input.projectId }
      );
      let version: Awaited<ReturnType<PresentationRepositoryPort['createPresentation']>>;
      try {
        version = await this.deps.presentationRepo.createPresentation(nodeId, deckSpec, {
          pptxBuffer,
          deckSource: source,
          ...(input.authorId ? { authorId: input.authorId } : {}),
          origin: 'codegen',
          ...(input.recordDocumentChange ? { recordDocumentChange: input.recordDocumentChange } : {}),
        });
      } catch {
        failBuild(
          'slides.persistence.commit_failed',
          'The new presentation revision could not be committed.'
        );
      }

      return {
        nodeId,
        versionId: version.revisionId,
        versionNumber: version.revision,
        deckSpec,
        pptxBuffer,
        diagnostics: compiled.diagnostics,
        parseWarnings: compiled.parseWarnings,
      };
    } catch (error) {
      await this.rollbackCreatedNode(nodeId, error);
      throw error;
    }
  }

  async buildFromSource(input: CodegenDeckBuildInput): Promise<CodegenDeckBuildResult> {
    const { source, current, expectedBase } = await this.readExistingBuildBase(input);
    const generated = await this.compileAuthoringInputFromSource(
      source,
      current.deckSpec.theme
    );
    const compiled = { ...generated, diagnostics: mergeCodegenDiagnostics(
      generated.diagnostics, compareManualEditRecords(current.deckSource, source),
    ) };
    const deckSpec = await this.buildOwnedDeckSpec(compiled, {
      documentId: input.nodeId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    });
    const committed = await this.materializeAndCommitDeckSpec(
      input,
      source,
      expectedBase,
      deckSpec,
    );

    return {
      ...committed,
      diagnostics: compiled.diagnostics,
      parseWarnings: compiled.parseWarnings,
    };
  }

  /** 人工编辑完成源码验证与 DeckSpec 编译后，只提交语义 revision。 */
  async commitManualEditFromSource(
    input: CodegenDeckBuildInput,
  ): Promise<CodegenManualEditCommitResult> {
    const { source, current, expectedBase } = await this.readExistingBuildBase(input);
    const compiled = await this.compileAuthoringInputFromSource(source, current.deckSpec.theme, input.onProgress);
    const deckSpec = await this.buildOwnedDeckSpec(compiled, { documentId: input.nodeId });
    // 完整编译可能新增/删除资源：只读已接管或接管新来源，记录精确可达集合，不运行 PPTX assembler。
    if (this.deps.imageSourceResolver) await resolveImageSources(structuredClone(deckSpec), this.deps.imageSourceResolver, { documentId: input.nodeId });
    input.onProgress?.('assets_completed');
    return this.commitDeferredDeckSpec(input, source, expectedBase, deckSpec, false);
  }

  /**
   * 只接受上层已经证明与当前作者源码等价的 DeckSpec 投影。
   * 投影资格由人工编辑 feature 判断；builder 统一保留 CAS、资源继承与延迟 PPTX 提交。
   */
  async commitManualEditFromProjectedDeckSpec(
    input: CodegenProjectedDeckBuildInput,
  ): Promise<CodegenManualEditCommitResult> {
    const { source, current, expectedBase } = await this.readExistingBuildBase(input);
    this.deps.recordSourceTheme?.(current.deckSpec.theme);
    return this.commitDeferredDeckSpec(input, source, expectedBase, input.deckSpec, true);
  }

  async buildDeckSpecFromSource(input: CodegenDeckBuildInput): Promise<DeckSpec> {
    if (input.sourceContext) {
      const compiled = await this.compileAuthoringInputFromSource(this.readNonEmptySource(input.source), input.sourceContext.theme);
      return this.buildOwnedDeckSpec(compiled, { documentId: input.nodeId });
    }
    let current: Awaited<ReturnType<PresentationRepositoryPort['getPresentation']>>;
    try {
      current = await this.deps.presentationRepo.getPresentation(input.nodeId);
    } catch {
      failBuild(
        'slides.persistence.commit_failed',
        'The current presentation theme could not be read.'
      );
    }
    const compiled = await this.compileAuthoringInputFromSource(
      this.readNonEmptySource(input.source),
      current?.deckSpec.theme
    );
    return this.buildOwnedDeckSpec(compiled, {
      documentId: input.nodeId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    });
  }

  /** 历史编译只接受版本自身主题，不能读取当前文稿补全旧上下文。 */
  async buildHistoricalDeckSpec(input: { nodeId: string; source: string; themeJson?: string }): Promise<DeckSpec> {
    const theme = readThemeSpecInput(input.themeJson ? JSON.parse(input.themeJson) : undefined);
    if (theme.error) throw new Error(theme.error);
    const compiled = await this.compileAuthoringInputFromSource(this.readNonEmptySource(input.source), theme.theme);
    return this.buildOwnedDeckSpec(compiled, { documentId: input.nodeId });
  }

  private async compileAuthoringInputFromSource(
    source: string,
    currentTheme?: DeckSpec['theme'],
    onProgress?: CodegenDeckBuildInput['onProgress'],
  ): Promise<CompiledDeckSource> {
    this.deps.recordSourceTheme?.(currentTheme);
    let markerIndex: SlideMarkerIndex;
    try {
      markerIndex = SlideMarkerIndex.build(source);
    } catch (error) {
      failBuild('slides.codegen.compose_contract', safeSourceFailureSummary(error));
    }
    onProgress?.('sandbox_started');
    const sandboxResult = await this.executeSource(source, currentTheme);
    onProgress?.('sandbox_completed');
    const rawPayload = readPptComposeRawPayload(sandboxResult.value);
    if (!rawPayload) {
      failBuild(
        'slides.codegen.compose_contract',
        'Sandbox result did not contain a compose payload.'
      );
    }

    onProgress?.('layout_started');
    const compiled = await this.compileComposeInput(rawPayload.rawPayload);
    onProgress?.('layout_completed');
    const diagnostics = mergeCodegenDiagnostics(
      validateLayoutTrace(rawPayload.layoutTrace, markerIndex.listSlides()),
      ...(isFlexComposeInput(rawPayload.rawPayload) ? [resolveManualEditTargets(rawPayload.rawPayload).diagnostics] : []),
      mapParseWarningsToCodegenDiagnostics(compiled.parseWarnings)
    );
    return {
      input: compiled.input,
      ...(isFlexComposeInput(rawPayload.rawPayload) && { flexPayload: rawPayload.rawPayload }),
      createSlideCallCount: markerIndex.listSlides().length,
      diagnostics,
      parseWarnings: compiled.parseWarningMessages,
    };
  }

  private async buildOwnedDeckSpec(
    compiled: CompiledDeckSource,
    context: { readonly documentId: string; readonly conversationId?: string },
  ): Promise<DeckSpec> {
    const facts = compiled.flexPayload && await prepareFlowMeasurements(compiled.input, this.deps.imageSourceResolver, context);
    let ownedInput = compiled.flexPayload && facts
      ? (await this.compileComposeInput(compiled.flexPayload, facts)).input
      : compiled.input;
    if (directComposeInputHasSvgGraphic(ownedInput)) {
      if (!this.deps.svgGraphicOwner) {
        failBuild(
          'slides.svg.store_unavailable',
          'Slides SVG Graphic ownership is unavailable.'
        );
      }
      ownedInput = await ownSvgGraphicSources(
        ownedInput,
        this.deps.svgGraphicOwner,
        context,
      );
    }

    let deckSpec: DeckSpec;
    try {
      deckSpec = buildDeckSpecFromDirectInput(ownedInput);
      deckSpec.authoringIdentityVersion = 1;
      deckSpec.layoutVersion = DECK_LAYOUT_VERSION;
      const manualWarnings = compiled.diagnostics.filter(diagnostic => diagnostic.code === 'manual_edit_suspended' || diagnostic.code === 'manual_edit_removed').map(diagnostic => diagnostic.message);
      if (manualWarnings.length) deckSpec.manualEditWarnings = manualWarnings;
      await materializeIntrinsicTextBoxes(deckSpec);
    } catch (error) {
      if (error instanceof PresentationBuildFailureError) throw error;
      failBuild('slides.codegen.compose_contract', safeSourceFailureSummary(error));
    }
    this.assertCreateSlideCountMatchesDeck(
      compiled.createSlideCallCount,
      deckSpec.slides.length,
    );
    return deckSpec;
  }

  private async readExistingBuildBase(input: CodegenDeckBuildInput): Promise<{
    readonly source: string;
    readonly current: NonNullable<Awaited<ReturnType<PresentationRepositoryPort['getPresentation']>>>;
    readonly expectedBase: CodegenDeckExpectedBase;
  }> {
    const source = this.readNonEmptySource(input.source);
    let current: Awaited<ReturnType<PresentationRepositoryPort['getPresentation']>>;
    try {
      current = await this.deps.presentationRepo.getPresentation(input.nodeId);
    } catch {
      failBuild(
        'slides.persistence.commit_failed',
        'The current presentation revision could not be read.'
      );
    }
    if (!current) {
      failBuild('slides.persistence.commit_failed', 'The presentation document no longer exists.');
    }
    const expectedBase = input.expectedBase ?? {
      revisionId: current.currentRevisionId,
      revision: current.currentRevision,
      sourceHash: current.sourceHash,
    };
    this.assertExpectedBase(input.nodeId, expectedBase, current);
    return { source, current, expectedBase };
  }

  private async materializeAndCommitDeckSpec(
    input: CodegenDeckBuildInput,
    source: string,
    expectedBase: CodegenDeckExpectedBase,
    deckSpec: DeckSpec,
  ): Promise<CodegenProjectedDeckBuildResult> {
    const pptxBuffer = await this.assembleDeckSpec(
      deckSpec,
      this.buildDeckAssembleOptions(
        input.nodeId,
        await this.resolvePresentationProjectId(input.nodeId),
        input.conversationId
      ),
      { nodeId: input.nodeId }
    );
    let version: Awaited<ReturnType<PresentationRepositoryPort['commitPresentation']>>;
    try {
      version = await this.deps.presentationRepo.commitPresentation(input.nodeId, deckSpec, {
        pptxBuffer,
        deckSource: source,
        baseRevisionId: expectedBase.revisionId,
        baseRevision: expectedBase.revision,
        origin: input.origin ?? 'codegen',
        ...(input.expectedDraftState ? { expectedDraftState: input.expectedDraftState } : {}),
        ...(input.manualEditReceipt ? { manualEditReceipt: input.manualEditReceipt } : {}),
        ...(input.recordDocumentChange ? { recordDocumentChange: input.recordDocumentChange } : {}),
      });
    } catch (error) {
      if (
        error instanceof PresentationDraftConflictError
        || error instanceof PresentationManualEditCommandConflictError
        || error instanceof PresentationStaleBaseError
        || error instanceof PresentationStaleSourceError
      ) {
        throw error;
      }
      failBuild(
        'slides.persistence.commit_failed',
        'The presentation revision could not be committed.'
      );
    }
    return {
      versionId: version.revisionId,
      versionNumber: version.revision,
      deckSpec,
      pptxBuffer,
    };
  }

  private async commitDeferredDeckSpec(
    input: CodegenDeckBuildInput,
    source: string,
    expectedBase: CodegenDeckExpectedBase,
    deckSpec: DeckSpec,
    inheritContext: boolean,
  ): Promise<CodegenManualEditCommitResult> {
    input.onProgress?.('persistence_started');
    try {
      const version = await this.deps.presentationRepo.commitPresentation(input.nodeId, deckSpec, {
        deferPptx: true,
        deckSource: source,
        baseRevisionId: expectedBase.revisionId,
        baseRevision: expectedBase.revision,
        origin: 'edit',
        ...(inheritContext ? { revisionContext: 'inherit_base' as const } : {}),
        ...(input.expectedDraftState ? { expectedDraftState: input.expectedDraftState } : {}),
        ...(input.manualEditReceipt ? { manualEditReceipt: input.manualEditReceipt } : {}),
        ...(input.recordDocumentChange ? { recordDocumentChange: input.recordDocumentChange } : {}),
      });
      return {
        versionId: version.revisionId,
        versionNumber: version.revision,
        deckSpec,
      };
    } catch (error) {
      if (
        error instanceof PresentationDraftConflictError
        || error instanceof PresentationManualEditCommandConflictError
        || error instanceof PresentationStaleBaseError
        || error instanceof PresentationStaleSourceError
      ) {
        throw error;
      }
      failBuild(
        'slides.persistence.commit_failed',
        'The presentation revision could not be committed.'
      );
    }
  }

  private buildDeckAssembleOptions(
    documentId: string,
    projectId: string | null,
    conversationId?: string
  ): DeckAssembleOptions {
    return {
      assetContext: {
        documentId,
        ...(projectId ? { projectId } : {}),
        ...(conversationId ? { conversationId } : {}),
      },
    };
  }

  private async resolvePresentationProjectId(nodeId: string): Promise<string | null> {
    try {
      return (await this.deps.workspaceService?.getPresentationProjectId?.(nodeId)) ?? null;
    } catch {
      failBuild(
        'slides.environment.workspace_unavailable',
        'Workspace could not resolve the presentation project.'
      );
    }
  }

  private async assembleDeckSpec(
    deckSpec: DeckSpec,
    assembleOptions?: DeckAssembleOptions,
    scope: SlidesEngineExecutionScope = {}
  ): Promise<Buffer> {
    try {
      return await this.deps.engine.assembleDeck({
        deckSpec,
        assembleOptions,
        context: createSlidesEngineExecutionContext('assembleDeck', scope),
      });
    } catch (error) {
      if (error instanceof PresentationBuildFailureError) throw error;
      if (error instanceof MathFormulaError) {
        failBuild(error.code, error.message);
      }
      if (error instanceof PresentationFormulaBuildExecutionError) {
        failBuild(error.formulaCode, error.message);
      }
      if (error instanceof PresentationBuildExecutionError && error.kind === 'contract') {
        failBuild('slides.materialization.contract_invalid', error.message);
      }
      if (error instanceof SvgGraphicMaterializationError) {
        failBuild(error.code, error.message);
      }
      const referenceId = randomUUID();
      this.deps.failureLogger?.error('slides.materialization.failed', {
        referenceId,
        code: 'slides.materialization.pptx_failed',
        presentationId: scope.nodeId ?? null,
        projectId: scope.projectId ?? null,
        title: deckSpec.title,
        slideCount: deckSpec.slides.length,
        layout: deckSpec.layout ?? '16x9',
        error: projectInternalError(error),
      });
      failBuild(
        'slides.materialization.pptx_failed',
        'Slides could not materialize the compiled deck as a PPTX package.',
        referenceId
      );
    }
  }

  private readNonEmptySource(source: string): string {
    if (source.trim().length === 0) {
      failBuild('slides.codegen.compose_contract', 'deck.js source must be non-empty.');
    }
    return source;
  }

  private assertExpectedBase(
    nodeId: string,
    expected: CodegenDeckExpectedBase,
    current: Awaited<ReturnType<PresentationRepositoryPort['getPresentation']>>
  ): void {
    if (!current) {
      failBuild('slides.persistence.commit_failed', 'The presentation document no longer exists.');
    }
    if (
      current.currentRevisionId !== expected.revisionId ||
      current.currentRevision !== expected.revision
    ) {
      throw new PresentationStaleBaseError(
        nodeId,
        expected.revisionId,
        expected.revision,
        current.currentRevisionId,
        current.currentRevision
      );
    }
    if (current.sourceHash !== expected.sourceHash) {
      throw new PresentationStaleSourceError(nodeId, expected.sourceHash, current.sourceHash);
    }
  }

  private async executeSource(
    source: string,
    currentTheme?: DeckSpec['theme']
  ): Promise<SandboxExecutionResult> {
    const designAnchor = currentTheme
      ? serializeDeckDesignAnchor(buildDeckDesignAnchor(currentTheme))
      : undefined;
    let result: SandboxExecutionResult;
    try {
      result = await this.deps.sandbox.execute({
        profileId: 'ppt_compose',
        language: 'javascript',
        source,
        profileMode: 'codegen-source',
        ...(designAnchor ? { inputs: { DECK_DESIGN: designAnchor } } : {}),
        capabilities: [
          {
            name: 'host.compose',
            maxBytes: CODEGEN_SOURCE_CAPABILITY_BYTES,
          },
        ],
      });
    } catch {
      failBuild(
        'slides.environment.sandbox_unavailable',
        'The deck.js sandbox runner is unavailable.'
      );
    }

    if (!result.success) {
      const errorType = result.error?.type;
      if (errorType === 'transport') {
        failBuild(
          'slides.environment.sandbox_unavailable',
          'The deck.js sandbox runner transport failed.'
        );
      }
      failBuild(
        'slides.codegen.sandbox',
        result.error?.message?.trim() || 'Sandbox execution failed without an error summary.'
      );
    }

    return result;
  }

  private async compileComposeInput(rawPayload: SandboxJsonObject, measurements?: FlowMeasurements): Promise<{
    input: DirectComposeInput;
    parseWarnings: readonly ParseWarning[];
    parseWarningMessages: string[];
  }> {
    let compiled: Awaited<
      ReturnType<PresentationComposeExecutionPort['compileComposePayload']>
    >;
    try {
      compiled = await this.deps.buildExecution.compileComposePayload(rawPayload, measurements);
    } catch (error) {
      failBuildExecution(error);
    }
    if (!compiled.ok) {
      if (compiled.kind === 'layout_unavailable') {
        failBuild('slides.environment.build_executor_unavailable', compiled.message);
      }
      failBuild(
        'slides.codegen.compose_contract',
        compiled.message,
      );
    }

    const direct = readCompiledDirectComposeInput(compiled.input);
    if (direct.error || !direct.input) {
      // 编译通过、回读却失败说明两侧代码不一致（例如执行器与主进程版本不同），属于内部缺陷；带上回读原因，否则只能看到“请重试”。
      failBuild(
        'slides.environment.build_executor_unavailable',
        `The Slides build executor returned an invalid compose result${direct.error ? `: ${direct.error}` : '.'}`,
      );
    }
    return {
      input: direct.input,
      parseWarnings: direct.parseWarningsStructured ?? [],
      parseWarningMessages: direct.parseWarnings ?? [],
    };
  }

  private assertCreateSlideCountMatchesDeck(
    createSlideCallCount: number,
    slideCount: number
  ): void {
    if (createSlideCallCount !== slideCount) {
      failBuild(
        'slides.codegen.slide_count_mismatch',
        `Top-level createSlide() call count ${createSlideCallCount} does not match composed slide count ${slideCount}.`
      );
    }
  }

  private async rollbackCreatedNode(nodeId: string | undefined, error: unknown): Promise<void> {
    if (!nodeId || !this.deps.workspaceService?.deletePresentationNode) {
      return;
    }

    try {
      await this.deps.workspaceService.deletePresentationNode(nodeId);
    } catch {
      failBuild(
        'slides.environment.workspace_unavailable',
        `The presentation build failed and Workspace could not roll back the created document; original failure: ${safeFailureCode(error)}.`
      );
    }
  }
}

function failBuild(
  code: PresentationBuildFailureCode,
  summary: string,
  referenceId?: string
): never {
  throw new PresentationBuildFailureError(createPresentationBuildFailure({
    code,
    summary,
    ...(referenceId ? { referenceId } : {}),
  }));
}

function failBuildExecution(error: unknown): never {
  if (error instanceof PresentationBuildExecutionError && error.kind === 'busy') {
    failBuild(
      'slides.environment.build_executor_busy',
      'Slides build execution capacity is currently full.',
    );
  }
  failBuild(
    'slides.environment.build_executor_unavailable',
    'The Slides build executor is unavailable.',
  );
}

function safeSourceFailureSummary(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'The deck.js compose contract is invalid.';
}

function safeFailureCode(error: unknown): string {
  return error instanceof PresentationBuildFailureError
    ? error.failure.code
    : 'slides.codegen.unknown';
}
