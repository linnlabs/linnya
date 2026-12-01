import type Database from 'better-sqlite3';
import type {
  DocumentDiffMode,
  DocumentDiffVersionEntry,
} from '@app/schemas/document-version-diff';
import type {
  DocumentRetainedHistorySnapshot,
  DocumentVersionDiffCapability,
  DocumentVersionDiffPairPayload,
} from '@linnya/plugin-host-contract/backend/documentVersionDiff';
import { DocumentVersionDiffError, resolveDocumentDiffVersionPair } from 'src/domains/document-history';
import { createMarkdownReadDatabase } from '../../../infrastructure/sqlite/markdownReadDatabaseAdapter';
import { MarkdownPendingRevisionReader } from '../../pending-revisions';
import { parseMarkdownDocJson, validateMarkdownDocJson } from '../../normalization';
import { flattenMarkdownDocumentBlocks, serializeMarkdownBlocks } from '../../../shared/markdownBlockProjection';

interface MarkdownVersionMetadataRow {
  readonly id: string;
  readonly version_number: number;
  readonly created_at: number;
}

interface MarkdownVersionContentRow {
  readonly version_number: number;
  readonly content_json: string;
  readonly char_count: number;
}

const EQUIVALENCE_NOTICE =
  'Compares committed Markdown versions only (canonical Markdown blocks); visual-only inline styling and uncommitted pending revisions are excluded. Inserted placeholder blocks may be present in committed snapshots.';

function projectVersionContent(
  contentJson: string,
  versionNumber: number,
  mode: DocumentDiffMode,
): { readonly text: string; readonly charCount: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contentJson);
  } catch (error) {
    throw new DocumentVersionDiffError(
      'version_corrupt',
      `Markdown version ${versionNumber} has invalid JSON content.`,
      { cause: error },
    );
  }
  try {
    const doc = validateMarkdownDocJson(parseMarkdownDocJson(parsed));
    if (mode === 'raw') {
      const text = `${JSON.stringify(doc, null, 2)}\n`;
      return { text, charCount: text.length };
    }
    const text = serializeMarkdownBlocks(flattenMarkdownDocumentBlocks(doc));
    return { text, charCount: text.length };
  } catch (error) {
    throw new DocumentVersionDiffError(
      'version_corrupt',
      `Markdown version ${versionNumber} failed document schema validation.`,
      { cause: error },
    );
  }
}

/**
 * 内建 Markdown 文档的只读版本历史与原子双版文本投影能力。
 * 全程在单次 SQLite 只读事务内读取元数据、选版与正文，绝不修改数据库或混入 pending 修订。
 */
export function createMarkdownVersionDiffCapability(
  db: Database.Database,
): DocumentVersionDiffCapability {
  const readDb = createMarkdownReadDatabase(db);
  const pendingReader = new MarkdownPendingRevisionReader(readDb);

  const readRetainedRows = (documentId: string): DocumentDiffVersionEntry[] => {
    const rows = db.prepare<[string], MarkdownVersionMetadataRow>(`
      SELECT id, version_number, created_at
      FROM document_versions
      WHERE node_id = ?
      ORDER BY version_number DESC
    `).all(documentId);

    return rows.map((row, index) => ({
      versionId: row.id,
      order: row.version_number,
      createdAt: Math.max(0, Math.trunc(row.created_at)),
      isCurrent: index === 0,
    }));
  };

  const readInTransaction = <T>(fn: () => T): T => db.transaction(fn).deferred();

  return {
    supportedModes: ['normalized', 'raw'],

    listRetained({ documentId }): DocumentRetainedHistorySnapshot {
      return readInTransaction(() => {
        const versions = readRetainedRows(documentId);
        const pendingCount = pendingReader.getPendingRevisionsCount(documentId);
        return {
          versions,
          hasPendingChanges: pendingCount > 0,
        };
      });
    },

    resolveAndReadDiffPair({ documentId, from, to, mode }): DocumentVersionDiffPairPayload {
      return readInTransaction(() => {
        const versions = readRetainedRows(documentId);
        const pair = resolveDocumentDiffVersionPair(versions, { from, to });

        const contentRows = db.prepare<[string, number, number], MarkdownVersionContentRow>(`
          SELECT version_number, content_json, char_count
          FROM document_versions
          WHERE node_id = ? AND version_number IN (?, ?)
        `).all(documentId, pair.from.order, pair.to.order);

        const byOrder = new Map(contentRows.map(row => [row.version_number, row]));
        const beforeRow = byOrder.get(pair.from.order);
        const afterRow = byOrder.get(pair.to.order);
        if (!beforeRow || !afterRow) {
          throw new DocumentVersionDiffError(
            'version_not_found',
            'Selected Markdown versions are no longer available.',
          );
        }

        const beforeProjected = projectVersionContent(beforeRow.content_json, pair.from.order, mode);
        const afterProjected = projectVersionContent(afterRow.content_json, pair.to.order, mode);
        const pendingRevisionCount = pendingReader.getPendingRevisionsCount(documentId);

        return {
          from: pair.from,
          to: pair.to,
          beforeText: beforeProjected.text,
          afterText: afterProjected.text,
          comparedScope: mode === 'raw' ? 'committed_document_json' : 'canonical_markdown_committed_versions',
          equivalenceNotice: EQUIVALENCE_NOTICE,
          hasPendingChanges: pendingRevisionCount > 0,
          domainSummary: {
            kind: 'markdown.version_diff.v1',
            schemaVersion: 1,
            truncated: false,
            totalItemCount: 1,
            omittedItemCount: 0,
            payload: {
              pendingRevisionCount,
              fromCharCount: beforeRow.char_count,
              toCharCount: afterRow.char_count,
            },
          },
        };
      });
    },
  };
}
