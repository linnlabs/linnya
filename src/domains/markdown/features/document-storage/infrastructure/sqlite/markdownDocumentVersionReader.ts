import type { MarkdownReadDatabase } from '../../../../definitions/markdownReadDatabase';
import type { MarkdownDocumentVersion } from '../../definitions/documentVersion';
import { isRecord } from '@linnya/foundation';

function parseDocumentVersion(value: unknown): MarkdownDocumentVersion | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  const nodeId = value.node_id;
  const versionNumber = value.version_number;
  const contentJson = value.content_json;
  const charCount = value.char_count;
  const createdAt = value.created_at;
  const authorId = value.author_id;
  if (
    typeof id !== 'string'
    || typeof nodeId !== 'string'
    || typeof versionNumber !== 'number'
    || typeof contentJson !== 'string'
    || typeof charCount !== 'number'
    || typeof createdAt !== 'number'
    || (authorId !== null && typeof authorId !== 'string')
  ) {
    throw new Error('document_versions returned an invalid Markdown version row');
  }
  return {
    id,
    node_id: nodeId,
    version_number: versionNumber,
    content_json: contentJson,
    char_count: charCount,
    created_at: createdAt,
    author_id: authorId,
  };
}

/** `document_versions` 的只读边界，可由 VFS 和完整 repository 共同复用。 */
export class MarkdownDocumentVersionReader {
  constructor(protected readonly readDb: MarkdownReadDatabase) {}

  getLatest(nodeId: string): MarkdownDocumentVersion | null {
    return parseDocumentVersion(this.readDb.get(`
      SELECT * FROM document_versions
      WHERE node_id = ?
      ORDER BY version_number DESC
      LIMIT 1
    `, [nodeId]));
  }

  /**
   * nodeIds 里当前版本正文含有 text 的文档（ASCII 不分大小写）。只是粗筛：
   * “被引用”找可能提及时先用它挑出少数几篇，再逐篇按正文结构核对，不必把整个项目的正文都解析一遍。
   * 正文以 JSON 存储，引号等字符被转义，所以按转义后的写法匹配。
   */
  listLatestContaining(nodeIds: readonly string[], text: string): string[] {
    if (!nodeIds.length) return [];
    const escaped = JSON.stringify(text).slice(1, -1).replace(/[!%_]/gu, character => '!' + character);
    const rows = this.readDb.all(`
      SELECT v.node_id FROM document_versions v
      WHERE v.node_id IN (${nodeIds.map(() => '?').join(', ')})
        AND v.version_number = (SELECT MAX(latest.version_number) FROM document_versions latest WHERE latest.node_id = v.node_id)
        AND v.content_json LIKE ? ESCAPE '!'
    `, [...nodeIds, `%${escaped}%`]);
    return rows.map(row => {
      if (!isRecord(row) || typeof row.node_id !== 'string') throw new Error('document_versions returned an invalid node id row');
      return row.node_id;
    });
  }

  /** 仍保留着的版本里，最近一版正文含有这段 JSON 文字的；用来找回刚从正文里删掉的内容。 */
  findLatestContainingJson(nodeId: string, json: string): MarkdownDocumentVersion | null {
    return parseDocumentVersion(this.readDb.get(`
      SELECT * FROM document_versions
      WHERE node_id = ? AND instr(content_json, ?) > 0
      ORDER BY version_number DESC
      LIMIT 1
    `, [nodeId, json]));
  }

  getById(nodeId: string, versionId: string): MarkdownDocumentVersion | null {
    return parseDocumentVersion(this.readDb.get(
      'SELECT * FROM document_versions WHERE node_id = ? AND id = ?', [nodeId, versionId],
    ));
  }

  get(nodeId: string, versionNumber: number): MarkdownDocumentVersion | null {
    return parseDocumentVersion(this.readDb.get(`
      SELECT * FROM document_versions
      WHERE node_id = ? AND version_number = ?
    `, [nodeId, versionNumber]));
  }
}
