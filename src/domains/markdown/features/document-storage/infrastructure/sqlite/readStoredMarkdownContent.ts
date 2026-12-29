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
interface VerifiedEditorContent {
  readonly digest: string;
  readonly hasAnnotations: boolean;
  /** 历史 char_count 可能沿用旧规则，只能记录本次进程实际算过的结果。 */
  readonly charCount?: number;
}
const verifiedEditorDocuments = new WeakMap<Database.Database, readonly VerifiedEditorContent[]>();

function contentDigest(json: string): string {
  return createHash('sha256').update(json, 'utf16le').digest('hex');
}

/** 正文刚经完整 schema 生成规范 JSON，切回时可按实际数据库内容复用同一校验结果。 */
function rememberVerifiedEditorContent(connection: Database.Database, entry: VerifiedEditorContent): void {
  const verified = verifiedEditorDocuments.get(connection) ?? [];
  const others = verified.filter(item => item.digest !== entry.digest);
  verifiedEditorDocuments.set(connection, [entry, ...others].slice(0, MAX_VERIFIED_DOCUMENTS));
}

function hasAnnotations(document: MarkdownDocJson): boolean {
  return document.content.some(root => Array.isArray(root.attrs?.annotations) && root.attrs.annotations.length > 0);
}

export function rememberSavedEditorContent(
  connection: Database.Database, version: MarkdownDocumentVersion, document: MarkdownDocJson,
): void {
  rememberVerifiedEditorContent(connection, { digest: contentDigest(version.content_json), charCount: version.char_count, hasAnnotations: hasAnnotations(document) });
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
  const digest = connection && contentDigest(version.content_json);
  const known = connection && verifiedEditorDocuments.get(connection)?.find(item => item.digest === digest);
  // 来回切换时只有正在编辑的文档产生新版本。命中也要更新次序，
  // 否则另一篇仍在反复打开的文档每八次保存就要重新构建一遍 PM 树。
  if (connection && known) rememberVerifiedEditorContent(connection, known);
  return {
    known,
    finish(parsed: MarkdownDocJson, document: MarkdownDocJson, matchesSource?: boolean) {
      // 身份约束跨越所有分批边界，不能只检查每批内是否重复。
      assertMarkdownDocumentBlockIdentities(document);
      // 旧数据可能省略默认属性，只有能够原样往返的正文下次才可以省掉 PM 树的构建。
      if (connection && digest && (matchesSource ?? JSON.stringify(document) === version.content_json)) {
        rememberVerifiedEditorContent(connection, { digest, hasAnnotations: hasAnnotations(parsed) });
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
) {
  return readSync(version, prepareContent(version, editorConnection));
}

/** 正文无批注时评论列表只需要转存表。未知内容仍须完整校验，不能按版本号或侧表是否为空推断。 */
export function readStoredCommentContent(version: MarkdownDocumentVersion, connection: Database.Database) {
  const read = prepareContent(version, connection);
  return read.known?.hasAnnotations === false ? null : readSync(version, read).content;
}

function readSync(version: MarkdownDocumentVersion, read: ReturnType<typeof prepareContent>) {
  const parsed = parseStoredContent(version);
  try {
    // 摘要覆盖每个根的身份和次序。命中仍交付新解析的树，避免任何调用方共享可变节点。
    const content = read.known ? parsed : read.finish(parsed, validateMarkdownDocJson(parsed));
    return { content, charCount: read.known?.charCount };
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', version.node_id, error);
  }
}

export const ROOTS_PER_TURN = 1024;

// 让出事件循环的时机与临时 PM 树的大小分开。缩小一批不会给普通文档额外增加异步等待。
const NORMALIZATION_BATCH_SIZE = 256;

/** 只比较规范 JSON 的原始码元，不从字符串猜根块边界。始终以实际 schema 的输出决定文档头尾。 */
function createBatchComparison(source: string, first: MarkdownDocJson) {
  const envelope = JSON.stringify({ ...first, content: [] });
  const slot = '"content":[]';
  const split = envelope.indexOf(slot) + slot.length - 1;
  const suffix = envelope.slice(split);
  let offset = split;

  return {
    matches(roots: MarkdownDocJson['content'], last: boolean) {
      if (offset === split && !source.startsWith(envelope.slice(0, split))) return false;
      const json = JSON.stringify(roots);
      const body = json.slice(1, -1);
      if (!source.startsWith(body, offset)) return false;
      offset += body.length;
      if (last) return offset + suffix.length === source.length && source.endsWith(suffix);
      return source[offset++] === ',';
    },
  };
}

/** 编辑器打开在读事务结束后按批让出事件循环。doc 的文法是 rootBlock+，不能拆开表格等单个根块。 */
export async function readStoredEditorContent(version: MarkdownDocumentVersion, connection: Database.Database) {
  const read = prepareContent(version, connection);
  const parsed = parseStoredContent(version);
  try {
    if (read.known) return parsed;
    if (parsed.content.length <= ROOTS_PER_TURN) return read.finish(parsed, validateMarkdownDocJson(parsed));

    let comparison: ReturnType<typeof createBatchComparison> | undefined;
    let normalized: MarkdownDocJson | undefined;
    for (let start = 0; start < parsed.content.length; start += NORMALIZATION_BATCH_SIZE) {
      if (start % ROOTS_PER_TURN === 0) await nextTurn();
      const end = start + NORMALIZATION_BATCH_SIZE;
      const batch = validateMarkdownDocJson({ ...parsed, content: parsed.content.slice(start, end) });
      if (!normalized) {
        comparison ??= createBatchComparison(version.content_json, batch);
        if (comparison.matches(batch.content, end >= parsed.content.length)) continue;
        // 先前各批已逐字一致。首处差异以后只留标准输出，不再尝试为旧格式登记摘要。
        normalized = { ...batch, content: parsed.content.slice(0, start) };
      }
      normalized.content.push(...batch.content);
    }
    await nextTurn();
    return read.finish(parsed, normalized ?? parsed, !normalized);
  } catch (error: unknown) {
    throw new MarkdownDocumentContentError('invalid_format', version.node_id, error);
  }
}
