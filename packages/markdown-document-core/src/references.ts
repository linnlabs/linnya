import { InlineDocumentReferenceAttrsSchema, type DocumentReferenceInput, type DocumentReferenceMarkdownBinding, type DocumentReferencePresentation, type JsonValue } from '@app/schemas';

export type ReferenceJsonObject = { [key: string]: JsonValue };

/**
 * 文档引用标签上的文字，编辑器标签与只读预览（含画布卡片）共用这一份，不能各写一套：
 * 目标已删除、在其他项目时说明状态，否则显示标题，没有标题时用通用的“文档”。
 * 只区分中文与其他语言（其他语言用英文），与预览的 locale 约定一致。
 */
export function documentReferenceLabel(presentation: Pick<DocumentReferencePresentation, 'status' | 'title'>, locale: string): string {
  const chinese = locale.startsWith('zh');
  if (presentation.status === 'deleted') return chinese ? '文档已删除' : 'Deleted document';
  if (presentation.status === 'outside_project') return chinese ? '其他项目的文档' : 'Document in another project';
  return presentation.title ?? documentReferenceGenericLabel(locale);
}

/** 还不知道目标状态（编辑器正在查询）或目标没有标题时的通用文字。 */
export function documentReferenceGenericLabel(locale: string): string {
  return locale.startsWith('zh') ? '文档' : 'Document';
}
export function referenceObject(value: JsonValue | undefined): ReferenceJsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}
export function referenceChildren(node: ReferenceJsonObject): JsonValue[] | null { return Array.isArray(node.content) ? node.content : null; }
export function collectDocumentReferenceInputs(content: JsonValue): DocumentReferenceInput[] {
  const result: DocumentReferenceInput[] = [];
  function visit(value: JsonValue): void {
    const node = referenceObject(value); if (!node) return;
    if (node.type === 'documentReference') { const attrs = InlineDocumentReferenceAttrsSchema.parse(node.attrs); result.push({ referenceId: attrs.referenceId, targetDocumentId: attrs.documentId, kind: 'inline' }); }
    for (const child of referenceChildren(node) ?? []) visit(child);
  }
  visit(content); return result;
}
export function workspaceReferenceHref(node: ReferenceJsonObject): string | null {
  if (!Array.isArray(node.marks)) return null;
  if (node.marks.some(mark => referenceObject(mark)?.type === 'code')) return null;
  for (const mark of node.marks) {
    const value = referenceObject(mark); const attrs = referenceObject(value?.attrs);
    if (value?.type === 'link' && typeof attrs?.href === 'string' && attrs.href.startsWith('workspace:')) return attrs.href;
  }
  return null;
}
/**
 * 链接目标按 Markdown 的规则还原：`%20` 这类转义解码，单独的 `%` 是普通字符。
 * 名称里的 `%` 很常见（“50% 方案”），照抄 locator 写成链接时不会转义，直接解码会抛错、整篇写入失败。
 */
export function normalizedReferencePath(href: string): string {
  return 'workspace:' + decodeURIComponent(href.slice('workspace:'.length).replace(/%(?![0-9A-Fa-f]{2})/gu, '%25'));
}
/**
 * 只编码会破坏 Markdown 链接或 URI 还原的字符。中文照原样留着：全编码后一条链接要多占几倍篇幅，
 * Agent 再编辑这一行时还得逐字抄对一长串百分号。
 */
const safeReferencePathAscii = /^[A-Za-z0-9\-_.!~*']$/u;
const encodedReferencePathUnicode = /[\p{Z}\p{C}]/u;
function encodeReferencePathSegment(segment: string): string {
  let encoded = '';
  for (const character of segment) {
    if (character.charCodeAt(0) < 0x80) {
      encoded += safeReferencePathAscii.test(character)
        ? character
        : encodeURIComponent(character).replace('(', '%28').replace(')', '%29');
    } else {
      encoded += encodedReferencePathUnicode.test(character) ? encodeURIComponent(character) : character;
    }
  }
  return encoded;
}
export function encodedReferencePath(path: string): string { return 'workspace:' + path.slice('workspace:'.length).split('/').map(encodeReferencePathSegment).join('/'); }
export function commonReferenceMarks(nodes: readonly ReferenceJsonObject[]): JsonValue[] {
  const first = nodes[0]; const marks = Array.isArray(first?.marks) ? first.marks : [];
  return marks.filter(mark => referenceObject(mark)?.type !== 'link' && nodes.every(node => Array.isArray(node.marks) && node.marks.some(other => JSON.stringify(other) === JSON.stringify(mark))));
}

/** 只处理解析器确认的 link marks；代码与裸字符串不会被重新解释。 */
export function transformWorkspaceReferenceLinks(content: JsonValue, resolve: (nodes: readonly ReferenceJsonObject[], href: string) => JsonValue): JsonValue {
  function transform(value: JsonValue): JsonValue {
    const node = referenceObject(value); if (!node || node.type === 'codeBlock') return value;
    const children = referenceChildren(node); if (!children) return node;
    const next: JsonValue[] = [];
    for (let index = 0; index < children.length; index += 1) {
      const child = referenceObject(children[index]); const href = child ? workspaceReferenceHref(child) : null;
      if (!child || !href) { next.push(transform(children[index])); continue; }
      if (child.type !== 'text') throw new Error('A workspace reference link must contain text.');
      const group = [child];
      while (index + 1 < children.length) { const following = referenceObject(children[index + 1]); if (!following || following.type !== 'text' || workspaceReferenceHref(following) !== href) break; group.push(following); index += 1; }
      next.push(resolve(group, href));
    }
    return { ...node, content: next };
  }
  return transform(content);
}

/** 已接纳修订按持久绑定恢复；不访问当前路径，防止同路径替换改变提案身份。 */
export function hydrateDocumentReferenceLinks(content: JsonValue, bindings: readonly DocumentReferenceMarkdownBinding[], used = new Set<string>()): JsonValue {
  return transformWorkspaceReferenceLinks(content, (nodes, href) => {
    const path = normalizedReferencePath(href); const label = nodes.map(node => typeof node.text === 'string' ? node.text : '').join('');
    const binding = bindings.find(candidate => candidate.path === path && candidate.label === label && !used.has(candidate.referenceId));
    if (!binding) throw new Error('Pending document reference has no admitted identity binding.');
    used.add(binding.referenceId); const marks = commonReferenceMarks(nodes);
    return { type: 'documentReference', attrs: { documentId: binding.targetDocumentId, referenceId: binding.referenceId, ...(binding.blockId ? { blockId: binding.blockId } : {}) }, ...(marks.length ? { marks } : {}) };
  });
}

/** 段落/小节引用要用的根块摘要：编辑器从 ProseMirror 节点、预览从 Workspace JSON 各自取出后交给下面的规则。 */
export interface ReferenceRootSummary {
  readonly id: string;
  /** 标题块的级别；不是标题时为 null。 */
  readonly headingLevel: number | null;
  readonly text: string;
}
/** 引用覆盖的根块下标区间 [start, end)。 */
export interface ReferenceBlockRange {
  readonly kind: 'section' | 'block';
  readonly start: number;
  readonly end: number;
}

/**
 * 一节：从标题到下一个同级或更高标题之前，含下级小节（用户 2026-12-06 确认）。不是标题的块只含自己。
 * 范围每次按目标当前结构算：改标题文字、在同篇里挪动块都还能定位；标题改成正文后按单段算。
 */
export function readReferenceBlockRange(roots: readonly ReferenceRootSummary[], blockId: string): ReferenceBlockRange | null {
  const start = roots.findIndex(root => root.id === blockId);
  if (start < 0) return null;
  const level = roots[start].headingLevel;
  if (level === null) return { kind: 'block', start, end: start + 1 };
  let end = start + 1;
  while (end < roots.length) {
    const next = roots[end].headingLevel;
    if (next !== null && next <= level) break;
    end += 1;
  }
  return { kind: 'section', start, end };
}

/**
 * 文档开头与文档名相同的一级标题就是文档标题本身：小节路径、标签和 @ 候选里不再重复它。
 * 文档名可能带 .md 扩展名，比较时去掉。
 */
function isTitleHeading(root: ReferenceRootSummary | undefined, documentTitle: string | null): boolean {
  if (!root || root.headingLevel !== 1 || !documentTitle) return false;
  const name = documentTitle.replace(/\.(md|markdown)$/iu, '').trim();
  return root.text.trim() === name;
}

/** 去掉文档标题后的根块；下标从 offset 起算，回到完整列表时加回去。 */
function contentRoots(roots: readonly ReferenceRootSummary[], documentTitle: string | null) {
  const offset = isTitleHeading(roots[0], documentTitle) ? 1 : 0;
  return { roots: roots.slice(offset), offset };
}

/** 标题所在的上级标题链（含自己），用于同名小节和 @ 候选的层级显示。 */
function readHeadingPath(roots: readonly ReferenceRootSummary[], index: number): string[] {
  const path: string[] = [];
  let level = roots[index]?.headingLevel ?? null;
  if (level === null) return path;
  path.unshift(roots[index].text.trim());
  for (let cursor = index - 1; cursor >= 0 && level > 1; cursor -= 1) {
    const candidate = roots[cursor].headingLevel;
    if (candidate !== null && candidate < level) { path.unshift(roots[cursor].text.trim()); level = candidate; }
  }
  return path;
}

const PARAGRAPH_LABEL_CHARACTERS = 16;

/**
 * 引用标签里“文档 › ”后面的部分：标题用标题文字；同篇有同名标题时带上级标题，再分不开时加该节段首；
 * 其他块用段首。块里没有文字（例如图片）或目标就是文档标题时返回空串，由调用方只显示文档名。
 * 找不到目标块返回 null。
 */
export function readReferenceBlockLabel(allRoots: readonly ReferenceRootSummary[], blockId: string, documentTitle: string | null): string | null {
  const absolute = allRoots.findIndex(root => root.id === blockId);
  if (absolute < 0) return null;
  const { roots, offset } = contentRoots(allRoots, documentTitle);
  if (absolute < offset) return '';
  const index = absolute - offset;
  const target = roots[index];
  if (target.headingLevel === null) return paragraphStart(target.text);
  const title = target.text.trim();
  const sameTitle = roots.filter(root => root.headingLevel !== null && root.text.trim() === title);
  if (sameTitle.length < 2) return title;
  const path = readHeadingPath(roots, index).join(' › ');
  const samePath = sameTitle.filter(root => readHeadingPath(roots, roots.indexOf(root)).join(' › ') === path);
  if (samePath.length < 2) return path;
  const following = roots[index + 1];
  const firstLine = following && following.headingLevel === null ? paragraphStart(following.text) : '';
  return firstLine ? `${path}（${firstLine}）` : path;
}

export interface ReferenceOutlineEntry {
  readonly blockId: string;
  /** 上级标题链（含自己），不含文档标题。 */
  readonly path: readonly string[];
}

/** 文档里可以单独引用的小节，按出现顺序；没有文字的标题不列。 */
export function readReferenceOutline(allRoots: readonly ReferenceRootSummary[], documentTitle: string | null): ReferenceOutlineEntry[] {
  const { roots } = contentRoots(allRoots, documentTitle);
  return roots.flatMap((root, index) => root.headingLevel !== null && root.text.trim()
    ? [{ blockId: root.id, path: readHeadingPath(roots, index) }]
    : []);
}

/**
 * 根块所在的小节名：它自己是标题就是自己，否则是它前面最近的标题。“被引用”列表据此写出某处引用在来源的哪一节。
 * 文档标题不算一节；在第一个标题之前、找不到块或标题没有文字时返回 null。
 */
export function readReferenceSectionTitle(allRoots: readonly ReferenceRootSummary[], blockId: string, documentTitle: string | null): string | null {
  const absolute = allRoots.findIndex(root => root.id === blockId);
  const { roots, offset } = contentRoots(allRoots, documentTitle);
  for (let index = absolute - offset; index >= 0; index -= 1) {
    if (roots[index].headingLevel === null) continue;
    const title = roots[index].text.trim();
    return title || null;
  }
  return null;
}

function paragraphStart(text: string): string {
  const compact = text.replace(/\s+/gu, ' ').trim();
  const characters = [...compact];
  return characters.length > PARAGRAPH_LABEL_CHARACTERS ? characters.slice(0, PARAGRAPH_LABEL_CHARACTERS).join('') + '…' : compact;
}

function collectJsonText(value: JsonValue | undefined): string {
  const node = referenceObject(value);
  if (!node) return '';
  if (typeof node.text === 'string') return node.text;
  return (referenceChildren(node) ?? []).map(collectJsonText).join('');
}

/** 从 Workspace Markdown JSON 取根块摘要；不认识的顶层节点不计入。 */
export function readWorkspaceReferenceRoots(document: JsonValue): ReferenceRootSummary[] {
  const doc = referenceObject(document);
  const roots: ReferenceRootSummary[] = [];
  for (const value of (doc ? referenceChildren(doc) : null) ?? []) {
    const root = referenceObject(value);
    const attrs = referenceObject(root?.attrs);
    if (root?.type !== 'rootBlock' || typeof attrs?.id !== 'string' || !attrs.id) continue;
    const content = referenceObject((referenceChildren(root) ?? [])[0]);
    const contentAttrs = referenceObject(content?.attrs);
    const level = content?.type === 'headingBlock' && typeof contentAttrs?.level === 'number' ? contentAttrs.level : null;
    roots.push({ id: attrs.id, headingLevel: level, text: collectJsonText(content ?? undefined) });
  }
  return roots;
}

/**
 * 只留引用覆盖的根块（一节或一段）的 Workspace Markdown JSON，悬停预览据此只显示这一部分。
 * 找不到目标块时返回 null。
 */
export function selectReferenceBlockDocument(document: JsonValue, blockId: string): JsonValue | null {
  const doc = referenceObject(document);
  const content = doc ? referenceChildren(doc) : null;
  if (!doc || !content) return null;
  const roots = readWorkspaceReferenceRoots(document);
  const range = readReferenceBlockRange(roots, blockId);
  if (!range) return null;
  const ids = new Set(roots.slice(range.start, range.end).map(root => root.id));
  return { ...doc, content: content.filter(value => {
    const id = referenceObject(referenceObject(value)?.attrs)?.id;
    return typeof id === 'string' && ids.has(id);
  }) };
}
