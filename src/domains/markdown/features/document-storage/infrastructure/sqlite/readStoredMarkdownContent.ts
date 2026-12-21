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

/** 只复用规范文本通过 schema 的事实。即使两次打开同一版本，返回的正文对象也要相互独立。 */
export function readStoredMarkdownContent(
  version: MarkdownDocumentVersion,
  editorConnection?: Database.Database,
): MarkdownDocJson {
  const { node_id: documentId, content_json: json } = version;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('unreadable', documentId, error);
  }
  try {
    const parsed = parseMarkdownDocJson(raw);
    // 不信任可复用的版本号。按 JS 字符串的原始码元核对，避免 UTF-8 替换字符混淆不同输入。
    const verified = editorConnection && verifiedEditorDocuments.get(editorConnection);
    const digest = editorConnection && contentDigest(json);
    const known = digest !== undefined && verified?.includes(digest);
    const document = known ? parsed : validateMarkdownDocJson(parsed);
    assertMarkdownDocumentBlockIdentities(document);
    // 旧数据可能省略默认属性，只有能够原样往返的正文下次才可以省掉 PM 树的构建。
    if (editorConnection && digest && !known && JSON.stringify(document) === json) {
      rememberVerifiedEditorContent(editorConnection, digest);
      // 首次与再次打开都交付从数据库解析出来的对象，避免 attrs 的原型随是否命中而变化。
      return parsed;
    }
    return document;
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', documentId, error);
  }
}
