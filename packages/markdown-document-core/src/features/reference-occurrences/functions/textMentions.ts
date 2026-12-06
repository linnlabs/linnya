import type { JsonValue } from '@app/schemas';
import { referenceChildren, referenceObject, type ReferenceJsonObject } from '../../../references';
import type { InlineAtomText, TextMention } from '../definitions/referenceOccurrence';
import { readIdentifiedRoots, readInlineLines, type InlinePiece } from './inlineText';
import { readSentenceContext } from './sentenceContext';

/**
 * “可能提及”按文档名找：去掉 .md 扩展名。太短的名字（一个汉字、两个字母）到处都能撞上，不找。
 * 名字里有汉字等非 ASCII 字时两个字起找，纯 ASCII 名字三个字起找。
 */
export function readMentionPhrase(documentTitle: string): string | null {
  const phrase = documentTitle.replace(/\.(md|markdown)$/iu, '').trim();
  const length = Array.from(phrase).length;
  const asciiOnly = /^[ -~]*$/u.test(phrase);
  return length >= (asciiOnly ? 3 : 2) ? phrase : null;
}

const WORD_CHARACTER = /[A-Za-z0-9_]/u;
const EXTENSION = /^\.(md|markdown)/iu;

/** 只把 ASCII 大写转小写，长度不变，下标能和原文对齐；中文等不受影响。 */
function foldAscii(text: string): string {
  return text.replace(/[A-Z]/gu, character => character.toLowerCase());
}

/** 写在代码或链接里的名字不算提及：代码是原样文本，链接已经指向别处。 */
function isPlainText(node: ReferenceJsonObject): boolean {
  if (node.type !== 'text') return false;
  return !(Array.isArray(node.marks) && node.marks.some(mark => {
    const type = referenceObject(mark)?.type;
    return type === 'code' || type === 'link';
  }));
}

/** 名字以字母数字开头或结尾时，要求那一侧不是字母数字，避免“Atlas”撞上“Atlassian”。中文没有词边界，不限制。 */
function isWordEdge(text: string, index: number, edgeCharacter: string): boolean {
  return !WORD_CHARACTER.test(edgeCharacter) || !WORD_CHARACTER.test(text[index] ?? '');
}

/** 一段文字节点里所有提到名字的范围（节点内下标）。写的是“名字.md”时把扩展名一起算进去，设为引用时一并换掉。 */
function matchesInText(text: string, phrase: string): { start: number; end: number }[] {
  const haystack = foldAscii(text), needle = foldAscii(phrase);
  const matches: { start: number; end: number }[] = [];
  for (let start = haystack.indexOf(needle); start >= 0; start = haystack.indexOf(needle, start + needle.length)) {
    if (!isWordEdge(text, start - 1, phrase[0])) continue;
    let end = start + needle.length;
    const extension = EXTENSION.exec(text.slice(end));
    // 扩展名以字母结尾，后面紧跟字母数字（例如 .mdx）就不是这个扩展名。
    if (extension && !WORD_CHARACTER.test(text[end + extension[0].length] ?? '')) end += extension[0].length;
    else if (!isWordEdge(text, end, phrase[phrase.length - 1])) continue;
    matches.push({ start, end });
  }
  return matches;
}

interface MentionHit {
  readonly rootBlockId: string;
  /** 从根块到所在文字节点的子节点下标。 */
  readonly path: readonly number[];
  /** 文字节点内的范围。 */
  readonly start: number;
  readonly end: number;
  readonly lineText: string;
  readonly lineStart: number;
}

/** 按出现顺序找出所有提及；ordinal 在每个根块里从 0 数起。设为引用、跳转选中、列表都走这一个函数，第几处才对得上。 */
function walkMentions(document: JsonValue, phrase: string, atomText: InlineAtomText): (MentionHit & { readonly ordinal: number })[] {
  const hits: (MentionHit & { readonly ordinal: number })[] = [];
  for (const { id, root } of readIdentifiedRoots(document)) {
    let ordinal = 0;
    for (const line of readInlineLines(root, atomText)) {
      line.pieces.forEach((piece: InlinePiece, index: number) => {
        if (!isPlainText(piece.node)) return;
        for (const match of matchesInText(piece.text, phrase))
          hits.push({ rootBlockId: id, path: [...line.path, index], start: match.start, end: match.end, lineText: line.text, lineStart: piece.start, ordinal: ordinal++ });
      });
    }
  }
  return hits;
}

/** 文档里所有写到 phrase 的普通文字，按出现顺序；ordinal 是在所在根块里的第几处。 */
export function findTextMentions(document: JsonValue, phrase: string, atomText: InlineAtomText): TextMention[] {
  return walkMentions(document, phrase, atomText).map(hit => ({
    rootBlockId: hit.rootBlockId,
    ordinal: hit.ordinal,
    context: readSentenceContext(hit.lineText, hit.lineStart + hit.start, hit.lineStart + hit.end),
  }));
}

/** 根块里第 ordinal 处提及的位置：子节点下标路径加文字节点内的范围。编辑器据此算出选区。 */
export function locateTextMention(root: JsonValue, phrase: string, ordinal: number): { readonly path: readonly number[]; readonly start: number; readonly end: number } | null {
  const document: JsonValue = { type: 'doc', content: [root] };
  return walkMentions(document, phrase, () => '').find(hit => hit.ordinal === ordinal) ?? null;
}

function replaceAt(value: JsonValue, path: readonly number[], replace: (node: ReferenceJsonObject) => JsonValue[]): JsonValue {
  const node = referenceObject(value);
  const children = node ? referenceChildren(node) : null;
  if (!node || !children) throw new Error('Mention path does not exist.');
  const [index, ...rest] = path;
  const next = rest.length
    ? children.map((child, position) => position === index ? replaceAt(child, rest, replace) : child)
    : children.flatMap((child, position) => {
      const target = referenceObject(child);
      return position === index && target ? replace(target) : [child];
    });
  return { ...node, content: next };
}

/**
 * 把根块里第 ordinal 处提及换成行内引用，其余正文不动。原文字的加粗等格式留在引用上。
 * 找不到这一处（正文已经改了）时返回 null，由调用方提示刷新。
 */
export function linkTextMention(
  document: JsonValue,
  location: { readonly rootBlockId: string; readonly ordinal: number; readonly phrase: string },
  reference: { readonly documentId: string; readonly referenceId: string },
): JsonValue | null {
  const doc = referenceObject(document);
  const roots = doc ? referenceChildren(doc) : null;
  if (!doc || !roots) return null;
  const rootIndex = roots.findIndex(value => referenceObject(referenceObject(value)?.attrs)?.id === location.rootBlockId);
  if (rootIndex < 0) return null;
  const hit = locateTextMention(roots[rootIndex], location.phrase, location.ordinal);
  if (!hit) return null;
  const root = replaceAt(roots[rootIndex], hit.path, node => {
    const text = typeof node.text === 'string' ? node.text : '';
    const attrs = { documentId: reference.documentId, referenceId: reference.referenceId };
    const atom: JsonValue = Array.isArray(node.marks) && node.marks.length
      ? { type: 'documentReference', attrs, marks: node.marks }
      : { type: 'documentReference', attrs };
    const part = (value: string): JsonValue[] => value ? [{ ...node, text: value }] : [];
    return [...part(text.slice(0, hit.start)), atom, ...part(text.slice(hit.end))];
  });
  return { ...doc, content: roots.map((value, index) => index === rootIndex ? root : value) };
}
