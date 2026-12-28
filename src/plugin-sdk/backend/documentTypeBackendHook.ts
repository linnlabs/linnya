/**
 * @file documentTypeBackendHook.ts
 * @description 后端文档类型 hook 契约与注册表。
 *
 * 中文说明：
 * - 通用 Workspace 工具 / VFS 只能认识“文档类型能力”，不能 import 某个插件的实现；
 * - 插件通过 backend contribution 注册 hook，平台侧按 docType 查询；
 * - enabled 过滤必须在注册表层执行，避免禁用插件后仍能通过通用工具读写该类型内容。
 */

import type {
  DocumentTypeBackendCreateObservationParams,
  DocumentTypeBackendCreateParams,
  DocumentTypeBackendCreateResult,
  DocumentTypeBackendDatabase,
  DocumentTypeBackendDuplicateParams,
  DocumentTypeBackendDuplicateResult,
  DocumentTypeBackendEditorReadParams,
  DocumentTypeBackendEditorReadResult,
  DocumentTypeBackendEditorWriteParams,
  DocumentTypeBackendEditorWriteResult,
  DocumentTypeBackendProjectCharCountParams,
  DocumentTypeBackendReadDatabase,
  DocumentTypeBackendReadParams,
  DocumentTypeBackendReadResult,
  DocumentTypeBackendSystemViewSpec,
  DocumentTypeBackendToolReadData,
  DocumentTypeBackendToolReadParams,
  DocumentTypeBackendToolReadResult,
  DocumentTypeBackendWriteObservationParams,
  DocumentTypeBackendWriteOperation,
  DocumentTypeBackendWriteParams,
  DocumentTypeBackendWriteResult,
} from '@linnya/plugin-host-contract/backend/documentTypeBackendHook';

export type {
  DocumentTypeBackendContentType,
  DocumentTypeBackendCreateObservationParams,
  DocumentTypeBackendCreateParams,
  DocumentTypeBackendCreateResult,
  DocumentTypeBackendDatabase,
  DocumentTypeBackendDuplicateParams,
  DocumentTypeBackendDuplicateResult,
  DocumentTypeBackendEditorReadParams,
  DocumentTypeBackendEditorReadResult,
  DocumentTypeBackendEditorWriteParams,
  DocumentTypeBackendEditorWriteResult,
  DocumentTypeBackendProjectCharCountParams,
  DocumentTypeBackendReadDatabase,
  DocumentTypeBackendReadParams,
  DocumentTypeBackendReadResult,
  DocumentTypeBackendStatement,
  DocumentTypeBackendSystemViewSpec,
  DocumentTypeBackendToolReadData,
  DocumentTypeBackendToolReadParams,
  DocumentTypeBackendToolReadResult,
  DocumentTypeBackendTransaction,
  DocumentTypeBackendWriteObservationParams,
  DocumentTypeBackendWriteOperation,
  DocumentTypeBackendWriteParams,
  DocumentTypeBackendWriteResult,
  DocumentTypeDiagnostic,
  DocumentTypeDiagnosticSeverity,
} from '@linnya/plugin-host-contract/backend/documentTypeBackendHook';

// 参数类型只在合同包定义一份：Host 曾各复制一份，合同加字段时复制品没跟上，类型上会静默丢掉插件需要的字段。

export interface DocumentTypeBackendHook {
  readonly ownsRecordTag?: true;
  readonly readRecordTagIds?: import('@linnya/plugin-host-contract/backend/documentTypeBackendHook').DocumentTypeBackendHook['readRecordTagIds'];
  readonly readRecordClaimReleasePatch?: import('@linnya/plugin-host-contract/backend/documentTypeBackendHook').DocumentTypeBackendHook['readRecordClaimReleasePatch'];
  readonly preview?: import('@linnya/plugin-host-contract/backend/documentPreview').DocumentPreviewCapability;
  readonly history?: import('@linnya/plugin-host-contract/backend/documentHistory').DocumentHistoryCapability;
  readonly versionDiff?: import('@linnya/plugin-host-contract/backend/documentVersionDiff').DocumentVersionDiffCapability;
  readonly comments?: import('@linnya/plugin-host-contract/backend/documentComments').DocumentCommentsCapability;
  readonly docType: string;
  readonly displayName: string;
  readonly fileExtension?: string;
  readonly fileExtensions?: readonly string[];
  readonly systemView?: DocumentTypeBackendSystemViewSpec;
  readonly systemViews?: readonly DocumentTypeBackendSystemViewSpec[];
  readonly isEnabled?: () => boolean;
  readonly formatCreateObservation?: (params: DocumentTypeBackendCreateObservationParams) => string;
  readonly formatWriteObservation?: (params: DocumentTypeBackendWriteObservationParams) => string;
  readonly createDocument?: (
    params: DocumentTypeBackendCreateParams
  ) => Promise<DocumentTypeBackendCreateResult> | DocumentTypeBackendCreateResult;
  readonly writeDocument?: (
    params: DocumentTypeBackendWriteParams
  ) => Promise<DocumentTypeBackendWriteResult> | DocumentTypeBackendWriteResult;
  readonly readEditorDocument?: (
    params: DocumentTypeBackendEditorReadParams
  ) => DocumentTypeBackendEditorReadResult | null;
  readonly writeEditorDocument?: (
    params: DocumentTypeBackendEditorWriteParams
  ) => DocumentTypeBackendEditorWriteResult;
  readonly duplicateDocument?: (
    params: DocumentTypeBackendDuplicateParams
  ) =>
    | Promise<DocumentTypeBackendDuplicateResult | null>
    | DocumentTypeBackendDuplicateResult
    | null;
  readonly readDocument?: (
    params: DocumentTypeBackendToolReadParams
  ) => Promise<DocumentTypeBackendToolReadResult | null> | DocumentTypeBackendToolReadResult | null;
  readonly readVfsContent?: (
    params: DocumentTypeBackendReadParams
  ) => DocumentTypeBackendReadResult | null;
  readonly readProjectCharCount?: (params: DocumentTypeBackendProjectCharCountParams) => number;
}

export interface DocumentTypeBackendHookLookupOptions {
  readonly includeDisabled?: boolean;
}

const hooks = new Map<string, DocumentTypeBackendHook>();

function isHookEnabled(hook: DocumentTypeBackendHook): boolean {
  return hook.isEnabled ? hook.isEnabled() : true;
}

export function registerDocumentTypeBackendHook(hook: DocumentTypeBackendHook): void {
  if (hooks.has(hook.docType)) {
    throw new Error(`[doc-type-hook] 重复注册文档类型 hook: ${hook.docType}`);
  }
  hooks.set(hook.docType, hook);
}

export function unregisterDocumentTypeBackendHook(
  docType: string,
  expectedHook?: DocumentTypeBackendHook
): boolean {
  const currentHook = hooks.get(docType);
  if (!currentHook) {
    return false;
  }
  if (expectedHook && currentHook !== expectedHook) {
    return false;
  }
  hooks.delete(docType);
  return true;
}

export function getDocumentTypeBackendHook(
  docType: string,
  options: DocumentTypeBackendHookLookupOptions = {}
): DocumentTypeBackendHook | undefined {
  const hook = hooks.get(docType);
  if (!hook) return undefined;
  if (!options.includeDisabled && !isHookEnabled(hook)) return undefined;
  return hook;
}

export function listDocumentTypeBackendHooks(
  options: DocumentTypeBackendHookLookupOptions = {}
): DocumentTypeBackendHook[] {
  return Array.from(hooks.values()).filter(hook => options.includeDisabled || isHookEnabled(hook));
}

export function listDocumentTypeBackendSystemViewSpecs(
  hook: DocumentTypeBackendHook
): DocumentTypeBackendSystemViewSpec[] {
  return [...(hook.systemView ? [hook.systemView] : []), ...(hook.systemViews ?? [])];
}
