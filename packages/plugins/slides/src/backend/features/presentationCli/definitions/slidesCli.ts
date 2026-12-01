import type {
  FontDeliveryAssessment,
  FontDeliveryStatus,
  OfficeFontFamily,
  PresentationInspectionRequest,
  SlidesDocumentBuildState,
  ToolBuildStatus,
} from '@plugin/slides/shared';
import type {
  ConversationFileLocator,
  FileLocator,
} from '@app/schemas/file-locator';
import type {
  DiagnosticCategory,
  DiagnosticFinding,
  DiagnosticPriority,
  DiagnosticScope,
} from '../../../engine/quality/definitions';
import type { PresentationInspectionResult } from '../../presentationInspection';
import type { PresentationRevisionOrigin, PresentationRevisionRecord } from '../../../persistence/definitions/presentationRepository';
import type { SlidesManualEditChange } from '../../presentationManualEditing';
import type {
  PluginFontFamilyCheckResult,
  PluginFontFamilyListRequest,
  PluginFontFamilyListResult,
} from '@plugin/backend/fontResolution';
import type {
  PresentationScreenshotRequest,
  PresentationScreenshotResult,
  SlidesScreenshotErrorCode,
} from '../../presentationScreenshot';

export const SLIDES_CLI_REPORT_KIND = 'linnya.slides.inspection-report' as const;
export const SLIDES_CLI_REPORT_VERSION = 10 as const;
export const SLIDES_CLI_FONT_CHECK_KIND = 'linnya.slides.font-check' as const;
export const SLIDES_CLI_FONT_LIST_KIND = 'linnya.slides.font-list' as const;
export const SLIDES_CLI_FONT_REPORT_VERSION = 2 as const;
export const SLIDES_CLI_RENDER_REPORT_KIND = 'linnya.slides.render-report' as const;
export const SLIDES_CLI_RENDER_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_EXPORT_REPORT_KIND = 'linnya.slides.export-report' as const;
export const SLIDES_CLI_EXPORT_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_HISTORY_REPORT_KIND = 'linnya.slides.history-report' as const;
export const SLIDES_CLI_HISTORY_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_DIFF_REPORT_KIND = 'linnya.slides.diff-report' as const;
export const SLIDES_CLI_DIFF_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_VERSION = '1.12.0' as const;

export const SlidesCliExitCode = {
  SUCCESS: 0,
  INVALID_ARGUMENTS: 2,
  PRESENTATION_UNAVAILABLE: 3,
  RENDER_FAILED: 4,
  OUTPUT_FAILED: 5,
  ENVIRONMENT_UNAVAILABLE: 6,
  INTERNAL_ERROR: 10,
} as const;

export type SlidesCliExitCode = (typeof SlidesCliExitCode)[keyof typeof SlidesCliExitCode];

interface SlidesCliPresentationCommandBase {
  readonly format?: 'json' | 'pretty';
  readonly databasePath?: string;
  readonly presentationId: string;
}

export interface SlidesCliRenderCommand extends SlidesCliPresentationCommandBase {
  readonly kind: 'render';
  /** 受管调用的输出目录；独立 CLI 未传入时由执行层生产 file: locator。 */
  readonly outputDirectoryReference?: ConversationFileLocator;
  readonly request: Omit<PresentationScreenshotRequest, 'presentationId'>;
}

export interface SlidesCliInspectCommand extends SlidesCliPresentationCommandBase {
  readonly kind: 'inspect';
  readonly request: Omit<PresentationInspectionRequest, 'presentationId'>;
}

export type SlidesCliPresentationCommand = SlidesCliRenderCommand | SlidesCliInspectCommand;

export interface SlidesCliFontCheckCommand {
  readonly format?: 'json' | 'pretty';
  readonly kind: 'fonts-check';
  readonly family: string;
}

export type SlidesCliFontListCommand =
  | {
    readonly format?: 'json' | 'pretty';
    readonly kind: 'fonts-list';
    readonly target: 'office';
    readonly script: PluginFontFamilyListRequest['script'];
  }
  | {
    readonly format?: 'json' | 'pretty';
    readonly kind: 'fonts-list';
    readonly target: 'local';
    readonly request: PluginFontFamilyListRequest;
  };

export type SlidesCliFontCommand = SlidesCliFontCheckCommand | SlidesCliFontListCommand;

/**
 * 导出当前版本的可编辑 PPTX 到会话目录。只有 Linnya App 内的调用（Shell 里的 linnya-slides、
 * 外部命令行的 plugin_cli）能提供受管输出目录；独立 CLI 只读数据库，不提供导出。
 */
export interface SlidesCliExportCommand {
  readonly kind: 'export';
  readonly format?: 'json' | 'pretty';
  readonly presentationId: string;
  readonly output: {
    readonly root: string;
    readonly directoryReference: ConversationFileLocator;
  };
}

/** 列出已保存的成功版本（新的在前），带来源，供 Agent 找到自己上次写入之后别人改过的版本。 */
export interface SlidesCliHistoryCommand {
  readonly kind: 'history';
  readonly format?: 'json' | 'pretty';
  readonly presentationId: string;
  readonly limit: number;
}

/**
 * 对比两个成功版本的 deck.js。完整 diff 写进会话目录，报告里只放统计和人工值块的逐项变化，
 * 避免大段 diff 超出工具结果窗口被截断。
 */
export interface SlidesCliDiffCommand {
  readonly kind: 'diff';
  readonly format?: 'json' | 'pretty';
  readonly presentationId: string;
  /** 缺省是 toVersion 的前一个保存版本。 */
  readonly fromVersion?: number;
  /** 缺省是当前版本。 */
  readonly toVersion?: number;
  readonly contextLines: number;
  /** 默认去掉编辑器加的系统身份标记再比；需要逐字核对时才包含。 */
  readonly includeIdentityMarkers: boolean;
  readonly output: {
    readonly root: string;
    readonly directoryReference: ConversationFileLocator;
  };
}

export type SlidesCliCommand =
  | SlidesCliPresentationCommand
  | SlidesCliFontCommand
  | SlidesCliExportCommand
  | SlidesCliHistoryCommand
  | SlidesCliDiffCommand;

export type SlidesCliInvocation =
  | { readonly kind: 'help'; readonly text: string }
  | { readonly kind: 'command'; readonly command: SlidesCliCommand };

export interface SlidesCliExecutionPort {
  readonly renderScreenshots: (
    request: PresentationScreenshotRequest,
    options?: { readonly signal?: AbortSignal }
  ) => Promise<PresentationScreenshotResult>;
  readonly inspectPresentation: (
    request: PresentationInspectionRequest
  ) => Promise<PresentationInspectionResult>;
}

export interface SlidesCliExportPort {
  /** 草稿是正常业务状态，先读状态才能给出“草稿未解决”的明确错误。 */
  readonly getDocumentBuildState: (presentationId: string) => Promise<SlidesDocumentBuildState>;
  readonly exportPptx: (presentationId: string) => Promise<{ readonly fileName: string; readonly buffer: Buffer }>;
}

export interface SlidesCliHistoryPort {
  /** 当前版本以它为准；有未通过的草稿时，草稿源码不在历史里。 */
  readonly getDocumentBuildState: (presentationId: string) => Promise<SlidesDocumentBuildState>;
  readonly listRevisions: (presentationId: string) => Promise<readonly PresentationRevisionRecord[]>;
  readonly readVersionSource: (presentationId: string, versionNumber: number) => Promise<string>;
}

export type WriteManagedSlidesFile = (input: {
  readonly root: string;
  readonly fileName: string;
  readonly bytes: Buffer;
}) => Promise<void>;

export interface SlidesCliFontExecutionPort {
  readonly checkFontFamily: (family: string) => Promise<PluginFontFamilyCheckResult>;
  readonly listFontFamilies: (
    request: PluginFontFamilyListRequest
  ) => Promise<PluginFontFamilyListResult>;
}

export interface SlidesCliExecutionResult {
  readonly exitCode: SlidesCliExitCode;
  readonly stdout: string;
  readonly stderr: string;
}

export type SlidesCliErrorCode =
  | 'slides.cli.invalid_arguments'
  | 'slides.cli.database_unavailable'
  | 'slides.cli.presentation_unavailable'
  | 'slides.cli.unresolved_draft'
  | 'slides.cli.version_unavailable'
  | 'slides.cli.font_catalog_unavailable'
  | 'slides.cli.output_write_failed'
  | SlidesScreenshotErrorCode
  | 'slides.cli.environment_unavailable'
  | 'slides.cli.internal_error';

export class SlidesCliError extends Error {
  readonly name = 'SlidesCliError';

  constructor(
    readonly code: SlidesCliErrorCode,
    readonly exitCode: SlidesCliExitCode,
    message: string
  ) {
    super(message);
  }
}

/** CLI 审计投影补充 registry 派生维度；finding 事实本身不重复存储它们。 */
export type SlidesCliDiagnosticFinding = DiagnosticFinding & {
  readonly action: string;
  readonly scope: DiagnosticScope;
  readonly category: DiagnosticCategory;
  readonly priority: DiagnosticPriority;
};

export interface SlidesCliDiagnosticRootGroup {
  readonly basis: 'declared_root' | 'shared_source';
  readonly key: string;
  readonly priority: DiagnosticPriority;
  readonly rootFindingId?: string;
  readonly findingIds: readonly string[];
}

export interface SlidesCliDiagnosticSummary {
  readonly rawFindingCount: number;
  readonly uniqueFindingCount: number;
  readonly rootGroupCount: number;
  readonly p0Count: number;
  readonly p1Count: number;
  readonly p2Count: number;
}

export interface SlidesCliInspectionReport {
  readonly manualEditWarnings?: readonly string[];
  readonly kind: typeof SLIDES_CLI_REPORT_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly presentation: {
    readonly id: string;
    readonly title: string;
    readonly versionId: string;
    readonly versionNumber: number;
    readonly sourceKind: PresentationInspectionResult['renderModel']['sourceKind'];
  };
  readonly slideSize: PresentationInspectionResult['renderModel']['slideSize'];
  readonly totalSlideCount: number;
  readonly requestedSlideNumbers: readonly number[];
  readonly shownSlideNumbers: readonly number[];
  readonly truncated: boolean;
  readonly buildStatus: ToolBuildStatus;
  readonly findingSummary: SlidesCliDiagnosticSummary;
  readonly rootGroups: readonly SlidesCliDiagnosticRootGroup[];
  readonly focus?: NonNullable<PresentationInspectionResult['feedback']['focus']>;
  /** 与 ppt_inspect 共享同一 finding 契约，不在 CLI 层二次降维。 */
  readonly findings: readonly SlidesCliDiagnosticFinding[];
}

export interface SlidesCliRenderReport {
  readonly kind: typeof SLIDES_CLI_RENDER_REPORT_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_RENDER_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly presentation: {
    readonly id: string;
    readonly versionId: string;
    readonly versionNumber: number;
  };
  readonly slides: readonly {
    readonly slideNumber: number;
    readonly locator: FileLocator;
  }[];
}

export interface SlidesCliExportReport {
  readonly kind: typeof SLIDES_CLI_EXPORT_REPORT_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_EXPORT_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly presentation: {
    readonly id: string;
    readonly versionId: string;
    readonly versionNumber: number;
  };
  readonly file: {
    readonly format: 'pptx';
    readonly fileName: string;
    readonly sizeBytes: number;
    readonly locator: ConversationFileLocator;
  };
}

export interface SlidesCliFontCheckReport extends PluginFontFamilyCheckResult {
  readonly kind: typeof SLIDES_CLI_FONT_CHECK_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_FONT_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  /** 本机安装事实之外，Windows 与 Mac 的 PowerPoint 能否打开这个字体。 */
  readonly office: Pick<FontDeliveryAssessment, 'status' | 'officeFamily' | 'alternatives'>;
}

export interface SlidesCliLocalFontListReport extends PluginFontFamilyListResult {
  readonly kind: typeof SLIDES_CLI_FONT_LIST_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_FONT_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly target: 'local';
}

export interface SlidesCliOfficeFontListItem {
  readonly family: string;
  readonly localNames: OfficeFontFamily['localNames'];
  readonly delivery: Exclude<FontDeliveryStatus, 'unavailable'>;
  /** 本机没有时，预览和测量用最接近的替代字体，PowerPoint 放映端仍用原字体。 */
  readonly installedHere: boolean;
}

export interface SlidesCliOfficeFontListReport {
  readonly kind: typeof SLIDES_CLI_FONT_LIST_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_FONT_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly target: 'office';
  readonly script: PluginFontFamilyListRequest['script'];
  readonly families: readonly SlidesCliOfficeFontListItem[];
}

export type SlidesCliFontListReport = SlidesCliLocalFontListReport | SlidesCliOfficeFontListReport;

export interface SlidesCliVersionReference {
  readonly versionId: string;
  readonly versionNumber: number;
  /** codegen：源码写入（write_file / edit_file 或 Agent）；edit：编辑器里的直接修改；restore：从历史恢复。 */
  readonly origin: PresentationRevisionOrigin;
  readonly createdAt: string;
}

export interface SlidesCliHistoryReport {
  readonly kind: typeof SLIDES_CLI_HISTORY_REPORT_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_HISTORY_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly presentation: {
    readonly id: string;
    readonly currentVersionNumber: number;
    /** 最近一次写入没通过构建；草稿源码只能用 read_file 读，不在下面的版本里。 */
    readonly hasUnresolvedDraft: boolean;
  };
  readonly totalVersionCount: number;
  readonly truncated: boolean;
  readonly versions: readonly (SlidesCliVersionReference & { readonly current: boolean })[];
}

export interface SlidesCliDiffReport {
  readonly kind: typeof SLIDES_CLI_DIFF_REPORT_KIND;
  readonly schemaVersion: typeof SLIDES_CLI_DIFF_REPORT_VERSION;
  readonly cliVersion: typeof SLIDES_CLI_VERSION;
  readonly presentation: { readonly id: string };
  readonly from: SlidesCliVersionReference;
  readonly to: SlidesCliVersionReference;
  /**
   * omitted：比较前去掉了 /*@slides-id:…*\/ 这类身份标记（行号不变，内容与文件差这些注释）；
   * included：逐字比较。编辑器第一次保存会给几百个调用点加标记，逐字比较时它们占满 diff。
   */
  readonly identityMarkers: 'omitted' | 'included';
  readonly changed: boolean;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly hunkCount: number;
  /**
   * compose.manualEdits 的净变化；编辑器里的拖动、改字、改色、删对象都只落在这里。
   * 源码不是编辑器能改的形状（没有唯一的 compose({...})、人工值块不是 JSON 字面量）时读不出，
   * 如实给出原因，此时只看 diff 文件。
   */
  readonly manualEdits:
    | { readonly readable: true; readonly changes: readonly SlidesManualEditChange[] }
    | { readonly readable: false; readonly reason: string };
  /** 两版相同时没有文件。 */
  readonly file: {
    readonly fileName: string;
    readonly sizeBytes: number;
    readonly locator: ConversationFileLocator;
  } | null;
}
