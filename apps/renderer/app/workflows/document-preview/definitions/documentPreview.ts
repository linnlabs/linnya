import type { InjectionKey } from 'vue';
import type { DocumentPreviewResult, DocumentReferencePresentation } from '@app/schemas';
import type { DocumentPreviewReadPorts } from '../orchestration/createDocumentPreviewController';
export interface DocumentPreviewTarget {
  readonly documentId: string;
  readonly projectId: string;
}
export interface DocumentPreviewPresentation {
  readonly target: DocumentPreviewTarget;
  readonly presentation: DocumentReferencePresentation;
  readonly preview: DocumentPreviewResult;
}
/** 可选读取端口注入键（测试或夹具提供时覆盖默认 IPC 读取，正式环境不注入）。 */
export const DOCUMENT_PREVIEW_READ_PORTS_KEY: InjectionKey<DocumentPreviewReadPorts> = Symbol(
  'document-preview-read-ports'
);
