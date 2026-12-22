import { setImmediate as nextTurn } from 'node:timers/promises';
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import {
  assertMarkdownDocumentBlockIdentities,
  parseMarkdownDocJson,
  validateMarkdownDocJson,
  type MarkdownDocJson,
} from '../../../normalization/runtime';
import { MarkdownDocumentContentError } from '../../definitions/markdownDocumentContentError';
import type { MarkdownDocumentVersion } from '../../definitions/documentVersion';

// 每次打开可能新建 service，校验记录仅在同一数据库连接内共用，不持有正文或旧视图。
const MAX_VERIFIED_DOCUMENTS = 8;
const verifiedEditorDocuments = new WeakMap<Database.Database, readonly string[]>();

function contentDigest(json: string): string {
  return createHash('sha256').update(json, 'utf16le').digest('hex');
}

/** 正文刚经完整 schema 生成规范 JSON，切回时可按实际数据库内容复用同一校验结果。 */
function rememberVerifiedEditorContent(connection: Database.Database, digest: string): void {
  const verified = verifiedEditorDocuments.get(connection) ?? [];
  verifiedEditorDocuments.set(connection, [digest, ...verified].slice(0, MAX_VERIFIED_DOCUMENTS));
}

export function rememberSavedEditorContent(connection: Database.Database, normalizedJson: string): void {
  rememberVerifiedEditorContent(connection, contentDigest(normalizedJson));
}

function parseStoredContent(version: MarkdownDocumentVersion) {
  let raw: unknown;
  try {
    raw = JSON.parse(version.content_json);
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('unreadable', version.node_id, error);
  }
  try {
    return parseMarkdownDocJson(raw);
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', version.node_id, error);
  }
}

// SQLite 只保证拿到同一版数据。即使版本号不变，也要按原始码元核对实际内容。
function prepareContent(version: MarkdownDocumentVersion, connection?: Database.Database) {
  const parsed = parseStoredContent(version);
  const digest = connection && contentDigest(version.content_json);
  const known = connection !== undefined && digest !== undefined && verifiedEditorDocuments.get(connection)?.includes(digest);
  return {
    parsed,
    known,
    finish(document: MarkdownDocJson) {
      // 身份约束跨越所有分批边界，不能只检查每批内是否重复。
      assertMarkdownDocumentBlockIdentities(document);
      // 旧数据可能省略默认属性，只有能够原样往返的正文下次才可以省掉 PM 树的构建。
      if (connection && digest && !known && JSON.stringify(document) === version.content_json) {
        rememberVerifiedEditorContent(connection, digest);
        // 首次和再次打开都返回从数据库解析的对象，保持 attrs 的原型一致。
        return parsed;
      }
      return document;
    },
  };
}

/** 事务内读取和普通调用方必须同步完成。 */
export function readStoredMarkdownContent(
  version: MarkdownDocumentVersion,
  editorConnection?: Database.Database,
): MarkdownDocJson {
  const read = prepareContent(version, editorConnection);
  try {
    return read.finish(read.known ? read.parsed : validateMarkdownDocJson(read.parsed));
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', version.node_id, error);
  }
}

const ROOTS_PER_TURN = 1024;

/** 仅编辑器打开可在读事务结束后让出事件循环。doc 的文法是 rootBlock+，不能拆开表格等单个根块。 */
export async function readStoredEditorContent(version: MarkdownDocumentVersion, connection: Database.Database) {
  const read = prepareContent(version, connection);
  const { parsed } = read;
  try {
    if (read.known) return read.finish(parsed);
    if (parsed.content.length <= ROOTS_PER_TURN) return read.finish(validateMarkdownDocJson(parsed));

    // 以首批的规范化结果保留 doc 自身的属性和 marks，其余批次只追加已校验的根。
    const validateBatch = (start: number) => validateMarkdownDocJson({
      ...parsed,
      content: parsed.content.slice(start, start + ROOTS_PER_TURN),
    });
    await nextTurn();
    const normalized = validateBatch(0);
    for (let start = ROOTS_PER_TURN; start < parsed.content.length; start += ROOTS_PER_TURN) {
      await nextTurn();
      normalized.content.push(...validateBatch(start).content);
    }
    await nextTurn();
    return read.finish(normalized);
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', version.node_id, error);
  }
}
