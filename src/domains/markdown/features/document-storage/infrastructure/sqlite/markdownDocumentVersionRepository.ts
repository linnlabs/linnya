import { createWorkspaceWriteTransaction } from '../../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

import { DocumentVersionListSchema, type DocumentVersionSummary } from '@app/schemas';
import { planDocumentVersionRetention } from 'src/domains/document-history';
import type {
  MarkdownDocumentVersion,
  SaveMarkdownDocumentVersionInput,
} from '../../definitions/documentVersion';
import { MarkdownDocumentVersionReader } from './markdownDocumentVersionReader';
import { createMarkdownReadDatabase } from '../../../../infrastructure/sqlite/markdownReadDatabaseAdapter';

interface VersionMetadata {
  readonly versionId: string;
  readonly order: number;
  readonly createdAt: number;
  readonly sourceId: string | null;
  readonly sourceCreatedAt: number | null;
}

/** 列表、对比和恢复共用实际保留的身份，仅读取元数据。 */
export function listMarkdownVersions(db: Database.Database, documentId: string): DocumentVersionSummary[] {
  const rows = db.prepare<[string], VersionMetadata>(`
    SELECT v.id AS versionId, v.version_number AS "order", v.created_at AS createdAt,
           r.source_id AS sourceId, r.source_created_at AS sourceCreatedAt
    FROM document_versions v LEFT JOIN markdown_version_restores r ON r.version_id = v.id
    WHERE v.node_id = ? ORDER BY v.version_number DESC
  `).all(documentId);
  return DocumentVersionListSchema.parse(rows.map(({ sourceId, sourceCreatedAt, ...row }, index) => ({
    ...row,
    isCurrent: index === 0,
    ...(sourceId === null ? {} : { restoredFrom: { versionId: sourceId, createdAt: sourceCreatedAt } }),
  })));
}

/** `document_versions` 的唯一 SQLite 访问边界。 */
export class MarkdownDocumentVersionRepository extends MarkdownDocumentVersionReader {
  private latestVersionNumberStmt?: Database.Statement<[string], { max_ver: number | null }>;
  private insertStmt?: Database.Statement<[string, string, number, string, number, number, string | null]>;
  private listVersionsStmt?: Database.Statement<[string], { versionId: string; order: number; createdAt: number }>;
  private annotatedJsonStmt?: Database.Statement<[string, string], { json: string }>;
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

  recordRestoration(versionId: string, source: MarkdownDocumentVersion): void {
    this.db.prepare(`
      INSERT INTO markdown_version_restores(version_id, source_id, source_created_at) VALUES (?, ?, ?)
    `).run(versionId, source.id, source.created_at);
  }

  private getDeleteVersionStmt(): Database.Statement<[string, string]> {
    this.deleteVersionStmt ??= this.db.prepare<[string, string]>(
      'DELETE FROM document_versions WHERE node_id = ? AND id = ?'
    );
    return this.deleteVersionStmt;
  }

  /**
   * 最新一版的正文，没有批注时返回 null。每次保存都要问一遍，多数文档没有批注：
   * 在 SQLite 里查，不为它们把整篇正文读进来再解析。正文是 JSON，正文文字里的引号会转义，不会误认。
   */
  readLatestAnnotatedJson(nodeId: string): string | null {
    this.annotatedJsonStmt ??= this.db.prepare<[string, string], { json: string }>(`
      SELECT content_json AS json FROM document_versions
      WHERE node_id = ? AND version_number = (SELECT MAX(version_number) FROM document_versions WHERE node_id = ?)
        AND instr(content_json, '"annotations":[{') > 0
    `);
    return this.annotatedJsonStmt.get(nodeId, nodeId)?.json ?? null;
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

    // 常规保存只需要编号和时间，沿用预编译查询，避免每次自动保存都关联恢复来源。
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
