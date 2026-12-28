import type { JsonValue } from '@app/schemas';
import { WORKSPACE_INLINE_BLOCK_TYPES } from '../../../definitions/workspaceInlineBlocks';
import { referenceChildren, referenceObject, type ReferenceJsonObject } from '../../../references';
import type { InlineAtomText } from '../definitions/referenceOccurrence';

/** 拼成一行文字后的一个行内节点。start 是它在整行文字里的起点（UTF-16 下标，与 ProseMirror 文本偏移一致）。 */
export interface InlinePiece {
  readonly node: ReferenceJsonObject;
  readonly start: number;
  readonly text: string;
}

/** 一个放行内内容的块，拼成一行文字。path 是从根块到它的子节点下标。 */
export interface InlineLine {
  readonly path: readonly number[];
  readonly text: string;
  readonly pieces: readonly InlinePiece[];
}

function pieceText(node: ReferenceJsonObject, atomText: InlineAtomText): string {
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  return atomText(node);
}

function readLine(container: ReferenceJsonObject, path: readonly number[], atomText: InlineAtomText): InlineLine {
  const pieces: InlinePiece[] = [];
  let text = '';
  for (const value of referenceChildren(container) ?? []) {
    const node = referenceObject(value);
    if (!node) continue;
    const piece = pieceText(node, atomText);
    pieces.push({ node, start: text.length, text: piece });
    text += piece;
  }
  return { path, text, pieces };
}

/** 根块里所有放行内内容的块，按出现顺序（表格按单元格）。 */
export function readInlineLines(root: JsonValue, atomText: InlineAtomText): InlineLine[] {
  const lines: InlineLine[] = [];
  function visit(value: JsonValue, path: readonly number[]): void {
    const node = referenceObject(value);
    if (!node) return;
    if (typeof node.type === 'string' && WORKSPACE_INLINE_BLOCK_TYPES.has(node.type)) {
      lines.push(readLine(node, path, atomText));
      return;
    }
    (referenceChildren(node) ?? []).forEach((child, index) => visit(child, [...path, index]));
  }
  visit(root, []);
  return lines;
}

/** 文档里的根块及其 ID，按顺序；没有 ID 的顶层节点不计入。 */
export function readIdentifiedRoots(document: JsonValue): { readonly id: string; readonly root: ReferenceJsonObject }[] {
  const doc = referenceObject(document);
  return ((doc ? referenceChildren(doc) : null) ?? []).flatMap(value => {
    const root = referenceObject(value);
    const id = referenceObject(root?.attrs)?.id;
    return root?.type === 'rootBlock' && typeof id === 'string' && id ? [{ id, root }] : [];
  });
}
