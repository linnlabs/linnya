import type { UserFacingMessage } from '@app/schemas';
import { SLIDES_PLUGIN_ID } from './pluginMeta';

/** @deprecated Use SLIDES_PLUGIN_ID from pluginMeta instead. */
export { SLIDES_PLUGIN_ID };

export const SLIDES_IPC = {
  recordApprovedPalette: 'slides:record-approved-palette',
  sourceSlices: 'slides:source-slices',
  inspect: 'slides:inspect',
  preview: 'slides:preview',
  buildState: 'slides:build-state',
  renderModel: 'slides:render-model',
  viewSnapshot: 'slides:view-snapshot',
  manualEdit: 'slides:manual-edit',
  importImage: 'slides:import-image',
  copyObjects: 'slides:copy-objects',
  manualEditHistory: 'slides:manual-edit-history',
  historyPreview: 'slides:history-preview',
  templatesList: 'slides:templates-list',
  // M6 决策：PPTX -> editable deck 的直接导入入口仍暂停。
  // 这里仅允许上传 PPTX 作为模板来源；重新接入文档导入前必须先补 imported->Konva 保真验收。
  templateImport: 'slides:template-import',
  export: 'slides:export',
} as const;

export const SLIDES_IPC_CHANNELS = [
  SLIDES_IPC.recordApprovedPalette,
  SLIDES_IPC.historyPreview,
  SLIDES_IPC.sourceSlices,
  SLIDES_IPC.inspect,
  SLIDES_IPC.preview,
  SLIDES_IPC.buildState,
  SLIDES_IPC.renderModel,
  SLIDES_IPC.viewSnapshot,
  SLIDES_IPC.copyObjects,
  SLIDES_IPC.importImage,
  SLIDES_IPC.manualEditHistory,
  SLIDES_IPC.manualEdit,
  SLIDES_IPC.templatesList,
  SLIDES_IPC.templateImport,
  SLIDES_IPC.export,
] as const;

export const SLIDES_PUSH_EVENTS = {
  imageExportProgress: 'slides:image-export-progress',
} as const;

export const SLIDES_PUSH_CHANNELS = [
  SLIDES_PUSH_EVENTS.imageExportProgress,
] as const;

export type SlidesIpcChannel = typeof SLIDES_IPC_CHANNELS[number];
export type SlidesPushChannel = typeof SLIDES_PUSH_CHANNELS[number];

export const SLIDES_TEMPLATE_IMPORT_MAX_BYTES = 50 * 1024 * 1024;

/**
 * 后台只在用户能据此动手解决的失败里附带这些稳定键；内部故障不填键，交由界面按操作给通用说明。
 * 键集合由共享层唯一定义，后端映射与前端双语文案表共同受它约束。
 */
export const SLIDES_BACKEND_FAILURE_MESSAGE_KEYS = [
  'slides.backendError.documentNotFound',
  'slides.backendError.imageInvalidFormat',
  'slides.backendError.imageTooLarge',
  'slides.backendError.imageStoreUnavailable',
  'slides.backendError.presentationImageUnavailable',
  'slides.backendError.copyDocumentChanged',
  'slides.backendError.copyUnsupportedTarget',
  'slides.backendError.exportTargetUnwritable',
  'slides.backendError.exportDiskFull',
  'slides.backendError.exportResolutionTooLarge',
  'slides.backendError.unresolvedDraft',
  'slides.backendError.sourceSelectionStale',
] as const;

export type SlidesBackendFailureMessageKey =
  typeof SLIDES_BACKEND_FAILURE_MESSAGE_KEYS[number];

const SLIDES_BACKEND_FAILURE_MESSAGE_KEY_SET: ReadonlySet<string> = new Set(
  SLIDES_BACKEND_FAILURE_MESSAGE_KEYS,
);

export function isSlidesBackendFailureMessageKey(
  key: string,
): key is SlidesBackendFailureMessageKey {
  return SLIDES_BACKEND_FAILURE_MESSAGE_KEY_SET.has(key);
}

export type SlidesIpcFailureKind = 'application' | 'delivery_unknown';

export type OperationResult<T = unknown> =
  | { success: true; data?: T }
  | {
      success: false;
      error: string;
      userMessage?: UserFacingMessage;
      diagnostic?: {
        code: 'validation' | 'missing' | 'disabled' | 'permission_denied' | 'missing_handler' | 'crash';
        pluginId?: string;
        channel?: string;
        message: string;
      };
    };

/**
 * Slides 插件 IPC 失败。
 * - `failureKind` 透传 Host 事实：`application` 为后台明确返回，`delivery_unknown` 为调用通道失败或回执不可验证。
 * - `userMessage` 仅在后台确认用户可动手解决时附带，说明文字由渲染端显示层按键翻译。
 */
export class SlidesIpcError extends Error {
  readonly failureKind: SlidesIpcFailureKind;
  readonly userMessage?: UserFacingMessage;

  constructor(
    message: string,
    options: {
      readonly failureKind?: SlidesIpcFailureKind;
      readonly userMessage?: UserFacingMessage;
    } = {},
  ) {
    super(message);
    this.name = 'SlidesIpcError';
    this.failureKind = options.failureKind ?? 'application';
    if (options.userMessage !== undefined) {
      this.userMessage = options.userMessage;
    }
  }
}
