import type { DeckSpec } from '@plugin/slides/shared';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { ImageSourceResolverPort, SlidesEngineExecutionAdapter } from '@plugin/slides/backend-engine-core';
import type { SandboxExecutionRequest, SandboxExecutionResult } from '@plugin/backend/sandboxRuntime';
import type { PresentationCommitOptions, PresentationRepositoryPort } from '../../persistence/index.js';
import type { PresentationSvgGraphicOwnerPort } from '../../features/presentationSvgGraphicOwnership/index.js';
import type { PresentationComposeExecutionPort } from '../../features/presentationBuildExecution/index.js';
import type { CodegenDiagnostic } from '../writeDiagnostics/index.js';
import type { PresentationFailureLogger } from '../../features/presentationBuildFailure/index.js';

export interface CodegenDeckCreateOptions {
  projectId: string;
  parentId?: string;
  authorId?: string;
  conversationId?: string;
  /** 入口绑定好执行者的账本登记口，随提交事务登记新建；见 PresentationCreateOptions。 */
  recordDocumentChange?: BackendPluginDocumentChangeRecorder;
}

export interface CodegenWorkspacePresentationPort {
  createPresentationNode?(options: CodegenDeckCreateOptions & { title: string }): Promise<string>;
  deletePresentationNode?(nodeId: string): Promise<void>;
  getPresentationProjectId?(nodeId: string): Promise<string | null>;
}

export interface CodegenDeckBuilderDeps {
  readonly imageSourceResolver?: ImageSourceResolverPort;
  /** 记录实际注入源码的主题；输出 DeckSpec.theme 可能被这次源码修改，不能用来重放输入。 */
  recordSourceTheme?: (theme: DeckSpec['theme']) => void;
  presentationRepo: Pick<
    PresentationRepositoryPort,
    'createPresentation' | 'commitPresentation' | 'getPresentation'
  >;
  engine: Pick<SlidesEngineExecutionAdapter, 'assembleDeck'>;
  sandbox: CodegenSandboxExecutor;
  workspaceService?: CodegenWorkspacePresentationPort;
  failureLogger?: CodegenDeckBuilderFailureLogger;
  svgGraphicOwner?: PresentationSvgGraphicOwnerPort;
  buildExecution: PresentationComposeExecutionPort;
}

export type CodegenDeckBuilderFailureLogger = PresentationFailureLogger;

export interface CodegenSandboxExecutor {
  execute(request: SandboxExecutionRequest): Promise<SandboxExecutionResult>;
}

export type CodegenDeckBuildPhase = 'sandbox_started' | 'sandbox_completed' | 'layout_started' | 'layout_completed' | 'assets_completed' | 'persistence_started';

export interface CodegenDeckBuildInput {
  /** 只读补充物化使用捕获修订自身主题，不重新读取 latest。 */
  readonly sourceContext?: { readonly theme: DeckSpec['theme'] };
  /** 进程内观察端口，不进入源码或 Worker DTO。 */
  readonly onProgress?: (phase: CodegenDeckBuildPhase) => void;
  nodeId: string;
  source: string;
  conversationId?: string;
  expectedBase?: CodegenDeckExpectedBase;
  expectedDraftState?: PresentationCommitOptions['expectedDraftState'];
  manualEditReceipt?: PresentationCommitOptions['manualEditReceipt'];
  origin?: 'codegen' | 'edit';
  /** 入口绑定好执行者的账本登记口，随提交事务登记这一版。 */
  recordDocumentChange?: PresentationCommitOptions['recordDocumentChange'];
}

export interface CodegenDeckExpectedBase {
  readonly revisionId: string;
  readonly revision: number;
  readonly sourceHash: string;
}

export interface CodegenDeckCreateInput extends CodegenDeckCreateOptions {
  source: string;
}

export interface CodegenDeckBuildResult {
  versionId: string;
  versionNumber: number;
  deckSpec: DeckSpec;
  pptxBuffer: Buffer;
  diagnostics: readonly CodegenDiagnostic[];
  parseWarnings: string[];
}

export interface CodegenManualEditCommitResult {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly deckSpec: DeckSpec;
}

export interface CodegenProjectedDeckBuildResult extends CodegenManualEditCommitResult {
  readonly pptxBuffer: Buffer;
}

export interface CodegenProjectedDeckBuildInput extends CodegenDeckBuildInput {
  readonly deckSpec: DeckSpec;
}

export interface CodegenDeckCreateResult extends CodegenDeckBuildResult {
  nodeId: string;
}
