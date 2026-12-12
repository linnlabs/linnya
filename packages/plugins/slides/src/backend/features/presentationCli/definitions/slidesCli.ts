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
export const SLIDES_CLI_REPORT_VERSION = 11 as const;
export const SLIDES_CLI_FONT_CHECK_KIND = 'linnya.slides.font-check' as const;
export const SLIDES_CLI_FONT_LIST_KIND = 'linnya.slides.font-list' as const;
export const SLIDES_CLI_FONT_REPORT_VERSION = 2 as const;
export const SLIDES_CLI_RENDER_REPORT_KIND = 'linnya.slides.render-report' as const;
export const SLIDES_CLI_RENDER_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_EXPORT_REPORT_KIND = 'linnya.slides.export-report' as const;
export const SLIDES_CLI_EXPORT_REPORT_VERSION = 1 as const;
export const SLIDES_CLI_VERSION = '1.14.0' as const;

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

export type SlidesCliCommand =
  | SlidesCliPresentationCommand
  | SlidesCliFontCommand
  | SlidesCliExportCommand;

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
  | 'slides.cli.presentation_build_failed'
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
  /** 仅供阅读的证据说明，机器判断仍读 code 和 evidence。 */
  readonly message: string;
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
  readonly contactSheet?: FileLocator;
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
