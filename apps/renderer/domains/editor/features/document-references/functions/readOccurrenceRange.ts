import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { locateTextMention } from '@linnya/markdown-document-core/reference-occurrences';
import type { DocumentOccurrenceHit } from '../definitions/documentOccurrenceJump';

/** 子节点下标路径（由同一个根块的 JSON 算出）加文字节点内的范围，换成文档位置。 */
function readPathRange(root: ProseMirrorNode, rootPos: number, path: readonly number[], start: number, end: number) {
  let node = root;
  let pos = rootPos + 1;
  for (const [depth, index] of path.entries()) {
    for (let sibling = 0; sibling < index; sibling += 1) pos += node.child(sibling).nodeSize;
    node = node.child(index);
    // 最后一层是文字节点本身，文字下标直接加在它的起点上；其余层要进到子节点内部。
    if (depth < path.length - 1) pos += 1;
  }
  return { from: pos + start, to: pos + end };
}

/** 根块里那一处在文档里的范围：引用是那个行内节点，提及是那段文字。正文已经改掉这一处时返回 null。 */
export function readOccurrenceRange(root: ProseMirrorNode, rootPos: number, hit: DocumentOccurrenceHit): { from: number; to: number } | null {
  if (hit.kind === 'mention') {
    const located = locateTextMention(root.toJSON(), hit.phrase, hit.ordinal);
    return located ? readPathRange(root, rootPos, located.path, located.start, located.end) : null;
  }
  let range: { from: number; to: number } | null = null;
  root.descendants((node, pos) => {
    const referenceId: unknown = node.attrs.referenceId;
    if (node.type.name === 'documentReference' && referenceId === hit.referenceId)
      range = { from: rootPos + 1 + pos, to: rootPos + 1 + pos + node.nodeSize };
    return range === null;
  });
  return range;
}
