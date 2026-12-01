import {
  DOCUMENT_DIFF_INLINE_MAX_BYTES,
  DocumentDiffDomainSummarySchema,
  DocumentVersionDiffReportSchema,
  DocumentVersionHistoryReportSchema,
  type DocumentDiffLineEndingPolicy,
  type DocumentDiffMode,
  type DocumentVersionDiffReport,
  type DocumentVersionHistoryReport,
} from '@app/schemas/document-version-diff';
import type {
  DocumentDiffViewerContext,
  DocumentVersionDiffCapability,
  DocumentVersionTarget,
} from '@linnya/plugin-host-contract/backend/documentVersionDiff';
import type { PluginToolContext } from '@linnya/plugin-host-contract/backend/toolRuntime';
import { computeUnifiedLineDiff, TextDiffError } from '@linnya/text-diff-core';
import { DocumentVersionDiffError } from '../definitions/documentVersionDiffError';
import { formatInlineUnifiedDiff } from '../functions/formatInlineUnifiedDiff';

export interface DocumentDiffTargetNode {
  readonly id: string;
  readonly projectId: string;
  readonly docType: string;
  readonly documentPath: string;
  readonly deletedAt?: number | null;
}

export interface PreparedDocumentVersionDiffResult {
  readonly reportWithoutOutput: Omit<DocumentVersionDiffReport, 'output'>;
  readonly unifiedDiff: string;
}

/**
 * 跨文档类型统一只读版本历史与 Diff 编排（无文件 IO；内联与 `--out` 写出由调用方决定）。
 */
export function createDocumentVersionDiffOperations(dependencies: {
  readonly resolveDocument: (input: {
    readonly projectId: string;
    readonly documentPath: string;
  }) => Promise<DocumentDiffTargetNode | null> | DocumentDiffTargetNode | null;
  readonly resolveProvider: (docType: string) => {
    readonly status: 'ready';
    readonly capability: DocumentVersionDiffCapability;
  } | {
    readonly status: 'plugin_unavailable' | 'diff_unsupported';
  };
  readonly createContext: (input: {
    readonly projectId: string;
    readonly conversationId?: string;
    readonly agentRunId?: string;
  }) => PluginToolContext;
}) {
  async function resolveCapability(input: {
    readonly projectId: string;
    readonly documentPath: string;
  }): Promise<{ readonly node: DocumentDiffTargetNode; readonly capability: DocumentVersionDiffCapability }> {
    const node = await dependencies.resolveDocument({
      projectId: input.projectId,
      documentPath: input.documentPath,
    });
    if (!node || node.deletedAt != null || node.projectId !== input.projectId) {
      throw new DocumentVersionDiffError(
        'document_not_found',
        `Document not found in current project: ${input.documentPath}`,
      );
    }
    const resolved = dependencies.resolveProvider(node.docType);
    if (resolved.status === 'ready') {
      return { node, capability: resolved.capability };
    }
    if (resolved.status === 'plugin_unavailable') {
      throw new DocumentVersionDiffError(
        'plugin_unavailable',
        `Document type "${node.docType}" plugin is not installed or enabled.`,
      );
    }
    throw new DocumentVersionDiffError(
      'diff_unsupported',
      `Document type "${node.docType}" does not support unified version diff.`,
    );
  }

  async function listHistory(input: {
    readonly projectId: string;
    readonly documentPath: string;
    readonly limit?: number;
    readonly viewer?: DocumentDiffViewerContext;
  }): Promise<DocumentVersionHistoryReport> {
    const limit = input.limit ?? 50;
    const { node, capability } = await resolveCapability(input);
    const snapshot = await capability.listRetained({
      documentId: node.id,
      context: dependencies.createContext({
        projectId: input.projectId,
        conversationId: input.viewer?.conversationId,
        agentRunId: input.viewer?.agentRunId,
      }),
    });
    const descending = [...snapshot.versions].sort((a, b) => b.order - a.order);
    return DocumentVersionHistoryReportSchema.parse({
      documentPath: node.documentPath,
      documentId: node.id,
      docType: node.docType,
      totalRetainedCount: descending.length,
      truncated: descending.length > limit,
      versions: descending.slice(0, limit),
      supportedModes: [...capability.supportedModes],
      ...(snapshot.hasPendingChanges === undefined ? {} : { hasPendingChanges: snapshot.hasPendingChanges }),
    });
  }

  async function prepareDiff(input: {
    readonly projectId: string;
    readonly documentPath: string;
    readonly from?: DocumentVersionTarget;
    readonly to?: DocumentVersionTarget;
    readonly mode?: DocumentDiffMode;
    readonly lineEndingPolicy?: DocumentDiffLineEndingPolicy;
    readonly contextLines?: number;
    readonly viewer?: DocumentDiffViewerContext;
  }): Promise<PreparedDocumentVersionDiffResult> {
    const mode: DocumentDiffMode = input.mode ?? 'normalized';
    const lineEndingPolicy: DocumentDiffLineEndingPolicy = input.lineEndingPolicy
      ?? (mode === 'raw' ? 'preserve' : 'normalize');
    const contextLines = input.contextLines ?? 3;
    const { node, capability } = await resolveCapability(input);
    if (!capability.supportedModes.includes(mode)) {
      throw new DocumentVersionDiffError(
        'mode_unsupported',
        `Document type "${node.docType}" does not support diff mode "${mode}" (supported: ${capability.supportedModes.join(', ')}).`,
      );
    }

    const pair = await capability.resolveAndReadDiffPair({
      documentId: node.id,
      from: input.from ?? { kind: 'previous_retained' },
      to: input.to ?? { kind: 'current' },
      mode,
      context: dependencies.createContext({
        projectId: input.projectId,
        conversationId: input.viewer?.conversationId,
        agentRunId: input.viewer?.agentRunId,
      }),
      viewer: input.viewer,
    });

    if (pair.domainSummary !== undefined) {
      const parsedSummary = DocumentDiffDomainSummarySchema.safeParse(pair.domainSummary);
      if (!parsedSummary.success) {
        throw new DocumentVersionDiffError(
          'diff_budget_exceeded',
          parsedSummary.error.issues[0]?.message ?? 'Domain summary failed validation or exceeded byte budget.',
          { cause: parsedSummary.error },
        );
      }
    }

    let diff;
    try {
      diff = computeUnifiedLineDiff(pair.beforeText, pair.afterText, {
        fromLabel: pair.fromLabel ?? `${node.documentPath} (v${pair.from.order})`,
        toLabel: pair.toLabel ?? `${node.documentPath} (v${pair.to.order})`,
        contextLines,
        lineEndingPolicy,
      });
    } catch (error: unknown) {
      if (error instanceof TextDiffError) {
        throw new DocumentVersionDiffError('diff_budget_exceeded', error.message, { cause: error });
      }
      throw error;
    }

    const reportWithoutOutput: Omit<DocumentVersionDiffReport, 'output'> = {
      documentPath: node.documentPath,
      documentId: node.id,
      docType: node.docType,
      mode,
      lineEndingPolicy,
      comparedScope: pair.comparedScope,
      equivalenceNotice: pair.equivalenceNotice,
      from: pair.from,
      to: pair.to,
      stats: {
        changed: diff.changed,
        addedLines: diff.addedLines,
        removedLines: diff.removedLines,
        hunkCount: diff.hunkCount,
        lineEndingChanged: diff.lineEndingChanged,
        fromTrailingNewline: diff.fromTrailingNewline,
        toTrailingNewline: diff.toTrailingNewline,
        fromLines: diff.fromLines,
        toLines: diff.toLines,
        normalizedLineEndings: diff.normalizedLineEndings,
      },
      ...(pair.domainSummary !== undefined ? { domainSummary: pair.domainSummary } : {}),
      ...(pair.hasPendingChanges === undefined ? {} : { hasPendingChanges: pair.hasPendingChanges }),
    };

    return {
      reportWithoutOutput,
      unifiedDiff: diff.unifiedDiff,
    };
  }

  async function diffInline(input: {
    readonly projectId: string;
    readonly documentPath: string;
    readonly from?: DocumentVersionTarget;
    readonly to?: DocumentVersionTarget;
    readonly mode?: DocumentDiffMode;
    readonly lineEndingPolicy?: DocumentDiffLineEndingPolicy;
    readonly contextLines?: number;
    readonly maxInlineBytes?: number;
    readonly viewer?: DocumentDiffViewerContext;
  }): Promise<DocumentVersionDiffReport> {
    const { reportWithoutOutput, unifiedDiff } = await prepareDiff(input);
    const output = formatInlineUnifiedDiff(
      unifiedDiff,
      input.maxInlineBytes ?? DOCUMENT_DIFF_INLINE_MAX_BYTES,
    );
    const notice = output.truncated
      ? `Inline unified diff truncated at ${output.displayedBytes} of ${output.totalBytes} bytes; rerun with --context 0, a narrower --from/--to range, or --out to write the complete .diff file.`
      : undefined;
    return DocumentVersionDiffReportSchema.parse({
      ...reportWithoutOutput,
      output,
      ...(notice ? { notice } : {}),
    });
  }

  return Object.freeze({
    listHistory,
    prepareDiff,
    diffInline,
  });
}
