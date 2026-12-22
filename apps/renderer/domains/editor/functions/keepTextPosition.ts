import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * 同一块换了内容后，原来块内偏移 offset 处的光标该在哪里：没变的字旁边原样不动，变了的那一截里尽量保持原偏移。
 */
export function keepTextPosition(previous: ProseMirrorNode, next: ProseMirrorNode, offset: number): number {
  let before = previous;
  let after = next;
  let contentStart = 1;
  // 逐层进到真正放文字的那一层再比，外层属性不同不影响光标。
  while (!before.inlineContent && before.childCount === 1 && after.childCount === 1
    && before.child(0).type === after.child(0).type) {
    before = before.child(0);
    after = after.child(0);
    contentStart++;
  }
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return offset;
  // 开头和结尾相同的部分可能重叠（例如“哈哈”变“哈哈哈”），以开头为准。
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const position = offset - contentStart;
  if (position <= start) return offset;
  if (position >= end.a + overlap) return offset + end.b - end.a;
  return contentStart + Math.min(position, end.b + overlap);
}
