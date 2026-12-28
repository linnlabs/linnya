import { Fragment, Mark, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { keepTextPosition } from './keepTextPosition';

interface PlacedRoot {
  readonly node: ProseMirrorNode;
  readonly position: number;
  readonly targetIndex: number;
}

/** 两边都在的根块里，不用挪动的最多能留下哪些（最长递增子序列）；挪了位置的按删除再插入处理。 */
function keptRootsFromEnd(roots: readonly PlacedRoot[]): PlacedRoot[] {
  const tails: number[] = [];
  const previous: number[] = [];
  roots.forEach((root, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (roots[tails[middle]].targetIndex < root.targetIndex) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const kept: PlacedRoot[] = [];
  for (let index = tails.length > 0 ? tails[tails.length - 1] : -1; index >= 0; index = previous[index]) {
    kept.push(roots[index]);
  }
  return kept;
}

function childrenBetween(node: ProseMirrorNode, from: number, to: number): ProseMirrorNode[] {
  return Array.from({ length: to - from }, (_, index) => node.child(from + index));
}

function replaceNodes(tr: Transaction, from: number, to: number, nodes: readonly ProseMirrorNode[]): void {
  if (from !== to || nodes.length > 0) tr.replaceWith(from, to, nodes);
}

const isInsertedByRevision = (node: ProseMirrorNode): boolean =>
  node.marks.some(mark => mark.type.name === 'revisionMark' && mark.attrs.changeType === 'insert');
const withoutMarks = (nodes: readonly ProseMirrorNode[]): Fragment =>
  Fragment.fromArray(nodes.map(node => node.mark(Mark.none)));

function sameInlineText(current: ProseMirrorNode, target: ProseMirrorNode): boolean {
  const kept: ProseMirrorNode[] = [];
  current.forEach(node => { if (!isInsertedByRevision(node)) kept.push(node); });
  return withoutMarks(kept).eq(withoutMarks(childrenBetween(target, 0, target.childCount)));
}

/** 与 alignInline 共用文字判定。仅格式变化和拒绝新增文字都必须保留段内的撤销映射。 */
function replacesParagraph(current: ProseMirrorNode, target: ProseMirrorNode): boolean {
  if (current === target || current.childCount !== 1 || target.childCount !== 1) return false;
  const before = current.child(0), after = target.child(0);
  return before.type.name === 'baseBlock' && before.type === after.type && before.inlineContent
    && !before.content.eq(after.content) && !sameInlineText(before, after);
}

/**
 * 文字没变时只加减标记，并去掉修订显示里标为新增的字（拒绝一条建议就是这种情况），用户之前的输入仍能撤销。
 * 文字变了返回 false，由上层整块替换。
 */
function alignInline(tr: Transaction, start: number, current: ProseMirrorNode, target: ProseMirrorNode): boolean {
  if (!sameInlineText(current, target)) return false;

  const changes: Array<() => void> = [];
  let targetOffset = 0;
  let exact = true;
  current.forEach((node, offset) => {
    const from = start + offset;
    if (isInsertedByRevision(node)) {
      changes.push(() => tr.delete(from, from + node.nodeSize));
      return;
    }
    const shift = from - targetOffset;
    target.nodesBetween(targetOffset, targetOffset + node.nodeSize, (wanted, position) => {
      if (Mark.sameSet(node.marks, wanted.marks)) return;
      const range: [number, number] = [shift + Math.max(position, targetOffset),
        shift + Math.min(position + wanted.nodeSize, targetOffset + node.nodeSize)];
      const removed = node.marks.filter(mark => !mark.isInSet(wanted.marks));
      const added = wanted.marks.filter(mark => !mark.isInSet(node.marks));
      const result = added.reduce<readonly Mark[]>((marks, mark) => mark.addToSet(marks),
        node.marks.filter(mark => mark.isInSet(wanted.marks)));
      // 标记先后顺序也算正文：对不上就会一直与基线不等，被当成未保存修改。
      if (!Mark.sameSet(result, wanted.marks)) exact = false;
      changes.push(() => {
        for (const mark of removed) tr.removeMark(...range, mark);
        for (const mark of added) tr.addMark(...range, mark);
      });
    });
    targetOffset += node.nodeSize;
  });
  if (!exact) return false;
  changes.reverse().forEach(change => change());
  return true;
}

/** 返回 false 表示只能整块替换；这时还没有写过任何步骤。 */
function alignContent(tr: Transaction, start: number, current: ProseMirrorNode, target: ProseMirrorNode): boolean {
  if (current.content.eq(target.content)) return true;
  if (current.inlineContent) return alignInline(tr, start, current, target);
  // 只有一层包装时把“替换”交给外层，最终换掉的是整个根块或整个单元格。
  if (current.childCount === 1 && target.childCount === 1) return alignInside(tr, start, current.child(0), target.child(0));

  const shorter = Math.min(current.childCount, target.childCount);
  let head = 0;
  while (head < shorter && current.child(head).eq(target.child(head))) head++;
  let tail = 0;
  while (tail < shorter - head
    && current.child(current.childCount - 1 - tail).eq(target.child(target.childCount - 1 - tail))) tail++;
  const before = childrenBetween(current, head, current.childCount - tail);
  const after = childrenBetween(target, head, target.childCount - tail);
  let end = start + current.content.size;
  for (let index = 0; index < tail; index++) end -= current.child(current.childCount - 1 - index).nodeSize;
  if (before.length !== after.length || before.some((node, index) => node.type !== after[index].type)) {
    const from = end - before.reduce((size, node) => size + node.nodeSize, 0);
    replaceNodes(tr, from, end, after);
    return true;
  }
  for (let index = before.length - 1; index >= 0; index--) {
    end -= before[index].nodeSize;
    alignNode(tr, end, before[index], after[index]);
  }
  return true;
}

function alignInside(tr: Transaction, position: number, current: ProseMirrorNode, target: ProseMirrorNode): boolean {
  if (current.type !== target.type || !Mark.sameSet(current.marks, target.marks)) return false;
  if (!alignContent(tr, position + 1, current, target)) return false;
  for (const key of Object.keys(target.attrs)) {
    // 改属性不移动位置，用户的撤销步骤和挂在节点上的装饰都不受影响。
    if (JSON.stringify(current.attrs[key]) !== JSON.stringify(target.attrs[key])) {
      tr.setNodeAttribute(position, key, target.attrs[key]);
    }
  }
  return true;
}

function alignNode(tr: Transaction, position: number, current: ProseMirrorNode, target: ProseMirrorNode): void {
  if (!alignInside(tr, position, current, target)) tr.replaceWith(position, position + current.nodeSize, target);
}

/** 光标所在的块被整块替换时，回到原来的字旁边；整个根块没了，落到前一块末尾。其余交给事务映射。 */
function keepSelection(tr: Transaction, previous: Selection): void {
  if (!(previous instanceof TextSelection)) return;
  const nextRoots = new Map<unknown, PlacedRoot>();
  tr.doc.forEach((node, position, targetIndex) => { nextRoots.set(node.attrs.id, { node, position, targetIndex }); });
  let moved = false;
  const positions: number[] = [];
  for (const $position of [previous.$anchor, previous.$head]) {
    let next = tr.mapping.map($position.pos);
    for (let depth = 1; depth <= $position.depth; depth++) {
      const place = tr.mapping.mapResult($position.before(depth), 1);
      if (!place.deletedAfter) continue;
      const root = nextRoots.get($position.node(1).attrs.id);
      if (!root) {
        const boundary = tr.mapping.map($position.before(1), -1);
        tr.setSelection(Selection.near(tr.doc.resolve(boundary), boundary === 0 ? 1 : -1));
        return;
      }
      const start = depth === 1 ? root.position : place.pos;
      const node = tr.doc.nodeAt(start);
      if (node) next = start + keepTextPosition($position.node(depth), node, $position.pos - $position.before(depth));
      moved = true;
      break;
    }
    positions.push(next);
  }
  if (moved) tr.setSelection(TextSelection.between(tr.doc.resolve(positions[0]), tr.doc.resolve(positions[1])));
}

/**
 * 把“当前文档 → 目标文档”的差异写进一个事务，正文之外的编辑器状态（撤销历史、插件状态、节点视图）都留着。
 *
 * 根块按稳定 ID 对齐。文字变了的块整块替换，不只替换不同的几个字：撤销历史按位置映射，用户一口气打的一句话中间
 * 被别处改了几个字时，撤销会把整句连同那几个字一起删掉；整块替换则让这一步自然作废。
 */
export function alignEditorDocument(tr: Transaction, target: ProseMirrorNode): Transaction {
  const selection = tr.selection;
  const targetIndexes = new Map<unknown, number>();
  target.forEach((node, _offset, index) => { targetIndexes.set(node.attrs.id, index); });
  const shared: PlacedRoot[] = [];
  tr.doc.forEach((node, position) => {
    const targetIndex = targetIndexes.get(node.attrs.id);
    if (targetIndex !== undefined) shared.push({ node, position, targetIndex });
  });

  // 从后往前写，前面根块的位置始终有效。
  let end = tr.doc.content.size;
  let targetEnd = target.childCount;
  const roots = keptRootsFromEnd(shared);
  for (let index = 0; index < roots.length; index++) {
    const root = roots[index];
    const rootEnd = root.position + root.node.nodeSize;
    replaceNodes(tr, rootEnd, end, childrenBetween(target, root.targetIndex + 1, targetEnd));
    const wanted = target.child(root.targetIndex);
    if (selection instanceof TextSelection && replacesParagraph(root.node, wanted)) {
      // 每一步替换都会保留一版中间文档和一张位置映射。只合并两边都相邻的整段替换，
      // 不跨越插入、删除、挪动或仍需保留段内历史的块。文字选区由 keepSelection 按根 ID 还原。
      let first = root;
      while (index + 1 < roots.length) {
        const left = roots[index + 1];
        if (left.position + left.node.nodeSize !== first.position || left.targetIndex + 1 !== first.targetIndex
          || !replacesParagraph(left.node, target.child(left.targetIndex))) break;
        first = left;
        index++;
      }
      replaceNodes(tr, first.position, rootEnd, childrenBetween(target, first.targetIndex, root.targetIndex + 1));
      end = first.position;
      targetEnd = first.targetIndex;
    } else {
      alignNode(tr, root.position, root.node, wanted);
      end = root.position;
      targetEnd = root.targetIndex;
    }
  }
  replaceNodes(tr, 0, end, childrenBetween(target, 0, targetEnd));
  if (tr.docChanged) keepSelection(tr, selection);
  return tr;
}
