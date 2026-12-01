import type {
  DocumentDiffDomainSummary,
  DocumentDiffMode,
  DocumentDiffVersionEntry,
  DocumentVersionDiffFailureCode,
} from '@app/schemas/document-version-diff';
import type { PluginToolContext } from './toolRuntime';

export type DocumentVersionTarget =
  | { readonly kind: 'current' }
  | { readonly kind: 'previous_retained' }
  | { readonly kind: 'order'; readonly order: number }
  | { readonly kind: 'version_id'; readonly versionId: string };

export interface DocumentDiffViewerContext {
  readonly conversationId?: string;
  readonly agentRunId?: string;
}

export interface DocumentRetainedHistorySnapshot {
  readonly versions: readonly DocumentDiffVersionEntry[];
  readonly hasPendingChanges?: boolean;
}

export interface DocumentVersionDiffPairPayload {
  readonly from: DocumentDiffVersionEntry;
  readonly to: DocumentDiffVersionEntry;
  readonly beforeText: string;
  readonly afterText: string;
  readonly fromLabel?: string;
  readonly toLabel?: string;
  readonly comparedScope: string;
  readonly equivalenceNotice: string;
  readonly domainSummary?: DocumentDiffDomainSummary;
  readonly hasPendingChanges?: boolean;
}

/** 文档类型可选提供的只读版本列表与原子双版文本投影能力（与恢复解耦）。 */
export interface DocumentVersionDiffCapability {
  readonly supportedModes: readonly DocumentDiffMode[];
  /** 返回全量仍保留的已提交版本元数据（不经面板精选裁剪）。 */
  listRetained(input: {
    readonly documentId: string;
    readonly context: PluginToolContext;
  }): DocumentRetainedHistorySnapshot | Promise<DocumentRetainedHistorySnapshot>;
  /**
   * 在文档 owner 自身的单次只读事务 / 并发安全作用域内解析目标版本对并读取两版内容，
   * 避免先列历史再读版本之间的竞态。
   */
  resolveAndReadDiffPair(input: {
    readonly documentId: string;
    readonly from: DocumentVersionTarget;
    readonly to: DocumentVersionTarget;
    readonly mode: DocumentDiffMode;
    readonly context: PluginToolContext;
    readonly viewer?: DocumentDiffViewerContext;
  }): DocumentVersionDiffPairPayload | Promise<DocumentVersionDiffPairPayload>;
}

export declare class DocumentVersionDiffError extends Error {
  readonly code: DocumentVersionDiffFailureCode;
  readonly availableOrders?: readonly number[];
  readonly cause?: unknown;
  constructor(
    code: DocumentVersionDiffFailureCode,
    message?: string,
    options?: {
      readonly availableOrders?: readonly number[];
      readonly cause?: unknown;
    },
  );
}

export declare function resolveDocumentDiffVersionPair(
  retained: readonly DocumentDiffVersionEntry[],
  selector?: {
    readonly from?: DocumentVersionTarget;
    readonly to?: DocumentVersionTarget;
  },
): {
  readonly from: DocumentDiffVersionEntry;
  readonly to: DocumentDiffVersionEntry;
};
