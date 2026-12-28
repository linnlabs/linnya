import type { MarkdownRevisionSnapshot } from '@app/schemas';
import { BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES } from '../definitions/backendRendererRequestRpc';
import { createJsonNodeCounter, isPlainRecord, MAX_JSON_NODES } from './backendRendererJsonValue';

// 页数还受总字节预算约束。密集表格可以独占一页，不能因它恰好落在页尾而拒绝合法文档。
const ROOTS_PER_PAGE = 1024;
const MAX_PAGES = 128;

type MarkdownTransfer = 'baseline' | 'snapshot';
export interface MarkdownPagePlan {
  readonly channel: string;
  readonly header: unknown;
  readonly pages: readonly unknown[][];
}

/** 只对编辑器正式请求与带版本快照拆根块。其余通道、插件、原位编辑请求和错误沿用原 codec。 */
function markdownTransferFor(channel: string, direction: 'request' | 'response', value: unknown): MarkdownTransfer | undefined {
  if (!isPlainRecord(value)) return;
  if (direction === 'request') {
    if (channel === 'workspace:commit-markdown-revision' && isPlainRecord(value.baseline)) return 'baseline';
  } else if ((channel === 'workspace:read-document' || channel === 'workspace:commit-markdown-revision')
    && value.success === true && isPlainRecord(value.data) && Array.isArray(value.data.pendingRevisions)
    && typeof value.data.versionNumber === 'number') {
    return 'snapshot';
  }
}

/** 头只存一份版本、Pending 与文档属性，正文页只能顺序填入同一次操作的头。 */
function separateRoots(value: unknown, transfer: MarkdownTransfer) {
  if (!isPlainRecord(value)) return null;
  const data = transfer === 'snapshot' ? value.data : value;
  if (!isPlainRecord(data)) return null;
  const field = transfer === 'snapshot' ? 'content' : 'baseline';
  const doc = data[field];
  if (!isPlainRecord(doc) || doc.type !== 'doc' || !Array.isArray(doc.content)) return null;
  const roots: readonly unknown[] = doc.content;
  const target: unknown[] = [];
  const fields = { ...data, [field]: { ...doc, content: target } };
  const header = transfer === 'snapshot' ? { ...value, data: fields } : fields;
  const headerNodes = createJsonNodeCounter()(header);
  if (headerNodes === null) return null;
  return { header, roots, target, headerNodes, fields };
}

function paginate(value: unknown, transfer: MarkdownTransfer) {
  const parts = separateRoots(value, transfer);
  if (!parts) return null;
  const { header, roots, headerNodes } = parts;
  // 这里只记录分界。普通文档和写事务内的容量检查都不必复制根块数组。
  const ends: number[] = [];
  const measure = createJsonNodeCounter();
  let total = headerNodes;
  let start = 0;
  let nodes = 1;
  for (let index = 0; index < roots.length; index++) {
    // 保留在完整响应里的深度，不能把深层对象提到顶层绕过限制。
    const size = measure(roots[index], transfer === 'snapshot' ? 4 : 3);
    if (size === null) return null;
    if (size >= MAX_JSON_NODES) throw new Error('Markdown 单块超过容量上限');
    if (index - start === ROOTS_PER_PAGE || nodes + size > MAX_JSON_NODES) {
      if (ends.length + 1 >= MAX_PAGES) throw new Error('Markdown 分片超过容量上限');
      ends.push(index);
      start = index;
      nodes = 1;
    }
    nodes += size;
    total += size;
  }
  // 原来能直接打开的文档仍用 UTF-8 快照，不增加文件与 Main 中的正文对象。
  if (total <= MAX_JSON_NODES) return { header, roots, ends: [] };
  ends.push(roots.length);
  return { header, roots, ends };
}

export function planMarkdownTransfer(channel: string, direction: 'request' | 'response', value: unknown): MarkdownPagePlan | undefined {
  const transfer = markdownTransferFor(channel, direction, value);
  if (!transfer) return;
  const plan = paginate(value, transfer);
  if (!plan?.ends.length) return;
  const { header, roots, ends } = plan;
  const pages = ends.map((end, index) => roots.slice(index ? ends[index - 1] : 0, end));
  return { channel, header, pages };
}

/** 小快照直接在 App Server 编码，超限快照先分片，扩展值交由 tagged codec 判定。 */
export function canEncodeMarkdownBytes(response: unknown): boolean {
  if (!isPlainRecord(response) || !isPlainRecord(response.data)) return false;
  const doc = response.data.content;
  return isPlainRecord(doc) && doc.type === 'doc' && Array.isArray(doc.content)
    && createJsonNodeCounter('probe')(response) !== null;
}

/** 事务内复用已生成的规范正文。整篇提交还须能回传带 success 字段的对象。 */
export function checkMarkdownSnapshot(snapshot: MarkdownRevisionSnapshot, contentJson?: string, reply?: 'commit'): void {
  const plan = paginate({ success: true, data: snapshot }, 'snapshot');
  if (!plan) throw new Error('Markdown 快照不是 JSON');
  const envelope = JSON.stringify({ ...snapshot, content: null });
  const dataBytes = Buffer.byteLength(envelope) - 'null'.length + Buffer.byteLength(contentJson ?? JSON.stringify(snapshot.content));
  const responseBytes = dataBytes + Buffer.byteLength(JSON.stringify({ success: true, data: null })) - 'null'.length;
  // 头里留空数组，原文的页间逗号换成两侧方括号，合计比完整响应多出页数加一字节。
  const wireBytes = plan.ends.length ? responseBytes + plan.ends.length + 1
    : reply === 'commit' ? responseBytes : dataBytes;
  if (wireBytes > BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES) {
    throw new Error('Markdown 快照超过桌面传输容量上限');
  }
}

// 只有正式快照在此位置有唯一的空 content 数组时才能直接接页。额外属性中也有
// 同名空数组时仍按对象装配，不能误把文档内容填入另一个字段。字符串内的引号已由 JSON 转义。
function snapshotByteParts(fields: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify(fields));
  const slot = '"content":[]';
  const index = header.indexOf(slot);
  if (index < 0 || header.lastIndexOf(slot) !== index) return null;
  const split = index + slot.length - 1;
  const chunks: Buffer[] = [header.subarray(0, split)];
  const comma = Buffer.from(',');
  return {
    append(bytes: Buffer) {
      // 写入端由 JSON.stringify 生成紧凑数组。每页已通过摘要、UTF-8、JSON 和节点预算核验。
      if (bytes[0] !== 0x5b || bytes[bytes.length - 1] !== 0x5d) throw new Error('Markdown 分片数组边界不合法');
      if (chunks.length > 1) chunks.push(comma);
      chunks.push(bytes.subarray(1, -1));
    },
    finish() {
      chunks.push(header.subarray(split));
      return Buffer.concat(chunks);
    },
  };
}

export function restoreMarkdownHeader(
  channel: string, direction: 'request' | 'response', header: unknown, count: number, acceptJsonBytes = false,
) {
  const transfer = markdownTransferFor(channel, direction, header);
  if (!transfer || count < 1 || count > MAX_PAGES) throw new Error('Markdown 分片头不合法');
  const parts = separateRoots(header, transfer);
  if (!parts || parts.roots.length) throw new Error('Markdown 分片头不能包含正文');
  const sendBytes = acceptJsonBytes && transfer === 'snapshot';
  const bytes = sendBytes ? snapshotByteParts(parts.fields) : null;
  let total = 0;
  return {
    finish() {
      if (!sendBytes) return parts.header;
      return { ...parts.header, data: bytes ? bytes.finish() : Buffer.from(JSON.stringify(parts.fields)) };
    },
    append(page: unknown, encoded: Buffer) {
      if (!Array.isArray(page) || !page.length || page.length > ROOTS_PER_PAGE
        || createJsonNodeCounter()(page, transfer === 'snapshot' ? 3 : 2) === null) {
        throw new Error('Markdown 分片内容不合法');
      }
      if (bytes) bytes.append(encoded);
      else parts.target.push(...page);
      total += page.length;
      return total;
    },
  };
}
