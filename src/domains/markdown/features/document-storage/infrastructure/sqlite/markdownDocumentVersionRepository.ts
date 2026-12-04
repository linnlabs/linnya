import { createWorkspaceWriteTransaction } from '../../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

import { DocumentVersionListSchema } from '@app/schemas';
import { planDocumentVersionRetention } from 'src/domains/document-history';
import type {
  MarkdownDocumentVersion,
  SaveMarkdownDocumentVersionInput,
} from '../../definitions/documentVersion';
import { MarkdownDocumentVersionReader } from './markdownDocumentVersionReader';
import { createMarkdownReadDatabase } from '../../../../infrastructure/sqlite/markdownReadDatabaseAdapter';

/** `document_versions` 的唯一 SQLite 访问边界。 */
export class MarkdownDocumentVersionRepository extends MarkdownDocumentVersionReader {
  private latestVersionNumberStmt?: Database.Statement<[string], { max_ver: number | null }>;
  private insertStmt?: Database.Statement<[string, string, number, string, number, number, string | null]>;
  private listVersionsStmt?: Database.Statement<[string], { versionId: string; order: number; createdAt: number }>;
  private deleteVersionStmt?: Database.Statement<[string, string]>;

  constructor(private readonly db: Database.Database) {
    super(createMarkdownReadDatabase(db));
  }

  private getLatestVersionNumberStmt(): Database.Statement<[string], { max_ver: number | null }> {
    this.latestVersionNumberStmt ??= this.db.prepare<[string], { max_ver: number | null }>(
      'SELECT MAX(version_number) AS max_ver FROM document_versions WHERE node_id = ?'
    );
    return this.latestVersionNumberStmt;
  }

  private getInsertStmt(): Database.Statement<[string, string, number, string, number, number, string | null]> {
    this.insertStmt ??= this.db.prepare<[string, string, number, string, number, number, string | null]>(`
      INSERT INTO document_versions (
        id,
        node_id,
        version_number,
        content_json,
        char_count,
        created_at,
        author_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    return this.insertStmt;
  }

  private getListVersionsStmt(): Database.Statement<[string], { versionId: string; order: number; createdAt: number }> {
    this.listVersionsStmt ??= this.db.prepare<[string], { versionId: string; order: number; createdAt: number }>(`
      SELECT id AS versionId, version_number AS "order", created_at AS createdAt
      FROM document_versions WHERE node_id = ? ORDER BY version_number DESC
    `);
    return this.listVersionsStmt;
  }

  private getDeleteVersionStmt(): Database.Statement<[string, string]> {
    this.deleteVersionStmt ??= this.db.prepare<[string, string]>(
      'DELETE FROM document_versions WHERE node_id = ? AND id = ?'
    );
    return this.deleteVersionStmt;
  }

  save(input: SaveMarkdownDocumentVersionInput): MarkdownDocumentVersion {
    // 仅查最大版本号，避免为递增版本号把上一版的整篇 content_json 读出内存。
    const latestRow = this.getLatestVersionNumberStmt().get(input.nodeId);
    const versionNumber = latestRow?.max_ver != null ? latestRow.max_ver + 1 : 1;
    const id = uuidv4();

    this.getInsertStmt().run(
      id,
      input.nodeId,
      versionNumber,
      input.contentJson,
      input.charCount,
      input.createdAt,
      input.authorId
    );

    const rows = this.getListVersionsStmt().all(input.nodeId);
    const versions = DocumentVersionListSchema.parse(rows.map((row, index) => ({
      ...row, isCurrent: index === 0,
    })));
    const plan = planDocumentVersionRetention(versions);
    if (plan.removeVersionIds.length > 0) {
      const remove = this.getDeleteVersionStmt();
      createWorkspaceWriteTransaction(this.db, () => {
        for (const versionId of plan.removeVersionIds) remove.run(input.nodeId, versionId);
      })();
    }

    return {
      id,
      node_id: input.nodeId,
      version_number: versionNumber,
      content_json: input.contentJson,
      char_count: input.charCount,
      created_at: input.createdAt,
      author_id: input.authorId,
    };
  }
}
