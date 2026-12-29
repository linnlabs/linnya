import { CANVAS_DIFF_MODES } from '../definitions/canvasDocumentHook';
import { z } from 'zod';
import type { DocumentDiffVersionEntry } from '@app/schemas/document-version-diff';
import type { DocumentVersionSummary } from '@app/schemas';
import { DocumentHistoryError } from '@plugin/backend/documentHistory';
import {
  DocumentVersionDiffError,
  resolveDocumentDiffVersionPair,
  type DocumentRetainedHistorySnapshot,
  type DocumentVersionDiffCapability,
  type DocumentVersionDiffPairPayload,
} from '@plugin/backend/documentVersionDiff';
import type { CanvasDatabase } from '../definitions/canvasDatabase';
import type { CanvasDocumentRuntime } from '../orchestration/createCanvasDocumentRuntime';
import { readCanvasHostDatabase } from '../functions/readCanvasHostContext';
import { readCanvasProjectionContext } from '../features/canvasDocument';
import { projectCanvasDiffSnapshots } from '../features/canvasVersionDiff';

function toDiffVersionEntry(entry: DocumentVersionSummary): DocumentDiffVersionEntry {
  return {
    versionId: entry.versionId,
    order: entry.order,
    createdAt: entry.createdAt,
    isCurrent: entry.isCurrent,
    ...(entry.restoredFrom ? { restoredFrom: entry.restoredFrom } : {}),
  };
}

function readRetainedEntries(
  runtime: CanvasDocumentRuntime,
  documentId: string
): readonly DocumentDiffVersionEntry[] {
  try {
    return runtime.versions.list(documentId).map(toDiffVersionEntry);
  } catch (error) {
    if (error instanceof DocumentVersionDiffError) throw error;
    if (
      error instanceof SyntaxError ||
      error instanceof z.ZodError ||
      (error instanceof DocumentHistoryError && error.code === 'version_corrupt')
    ) {
      throw new DocumentVersionDiffError(
        'version_corrupt',
        'Canvas retained version metadata is corrupted.',
        { cause: error }
      );
    }
    throw error;
  }
}

function readVersionSnapshot(
  runtime: CanvasDocumentRuntime,
  documentId: string,
  versionId: string
) {
  try {
    return runtime.versions.preview(documentId, versionId);
  } catch (error) {
    if (error instanceof DocumentVersionDiffError) throw error;
    if (error instanceof DocumentHistoryError) {
      if (error.code === 'version_corrupt') {
        throw new DocumentVersionDiffError(
          'version_corrupt',
          'Selected Canvas version is corrupted.',
          {
            cause: error,
          }
        );
      }
      if (error.code === 'version_not_found' || error.code === 'history_unavailable') {
        throw new DocumentVersionDiffError(
          'version_not_found',
          'Selected Canvas version is no longer retained.',
          { cause: error }
        );
      }
    }
    throw new DocumentVersionDiffError('version_corrupt', 'Unable to reconstruct Canvas version.', {
      cause: error,
    });
  }
}

/** 画布实现只做同步 SQLite 事务，声明精确返回类型便于调用方直接读取结果。 */
export interface CanvasVersionDiffCapability extends DocumentVersionDiffCapability {
  listRetained(
    input: Parameters<DocumentVersionDiffCapability['listRetained']>[0]
  ): DocumentRetainedHistorySnapshot;
  resolveAndReadDiffPair(
    input: Parameters<DocumentVersionDiffCapability['resolveAndReadDiffPair']>[0]
  ): DocumentVersionDiffPairPayload;
}

/** 画布文档的只读版本历史列表与原子双版文本投影能力（严格复用历史反放并在单事务内完成选择与读取）。 */
export function createCanvasVersionDiffCapability(
  runtimeFor: (database: CanvasDatabase) => CanvasDocumentRuntime
): CanvasVersionDiffCapability {
  return {
    supportedModes: CANVAS_DIFF_MODES,
    listRetained({ documentId, context }) {
      const database = readCanvasHostDatabase(context);
      return database
        .transaction(() => ({
          versions: readRetainedEntries(runtimeFor(database), documentId),
        }))
        .deferred();
    },
    resolveAndReadDiffPair({ documentId, from, to, mode, context, viewer }) {
      const database = readCanvasHostDatabase(context);
      return database
        .transaction(() => {
          const runtime = runtimeFor(database);
          const versions = readRetainedEntries(runtime, documentId);
          const pair = resolveDocumentDiffVersionPair(versions, { from, to });
          const fromSnapshot = readVersionSnapshot(runtime, documentId, pair.from.versionId);
          const toSnapshot = readVersionSnapshot(runtime, documentId, pair.to.versionId);
          const projected = projectCanvasDiffSnapshots({
            fromSnapshot,
            toSnapshot,
            fromContext: readCanvasProjectionContext(database, fromSnapshot),
            toContext: readCanvasProjectionContext(database, toSnapshot),
            mode,
            viewerConversationId: viewer?.conversationId,
          });
          return {
            from: pair.from,
            to: pair.to,
            beforeText: projected.beforeText,
            afterText: projected.afterText,
            fromLabel: `v${pair.from.order} (seq ${fromSnapshot.sequence})`,
            toLabel: `v${pair.to.order} (seq ${toSnapshot.sequence})`,
            comparedScope:
              mode === 'raw'
                ? 'canvas_retained_snapshot_redacted_actor_with_geometry'
                : 'canvas_retained_snapshot_normalized_content',
            equivalenceNotice:
              mode === 'raw'
                ? 'Compares Canvas retained snapshots with geometry, stacking order, revision, timestamps, and redacted actor metadata (never exposes conversationId or runId).'
                : 'Compares Canvas retained snapshots by semantic content and visible properties; card geometry/stacking (x, y, width, height, order) and revision/actor timestamps are normalized out (see domainSummary for layoutOnlyMoved).',
            domainSummary: projected.domainSummary,
          };
        })
        .deferred();
    },
  };
}
