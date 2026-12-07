import type { SemanticDocumentPort } from '../../../definitions/semanticLayer';

/** 能力由 Host 按文档类型登记；项目与回收状态始终取当前节点。 */
export interface RecordContainerAccess {
  readonly documents: SemanticDocumentPort;
  readonly acceptsRecords: (nodeType: string) => boolean;
}
