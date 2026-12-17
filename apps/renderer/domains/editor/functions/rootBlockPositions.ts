import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { StepMap } from '@tiptap/pm/transform';

export interface RootBlockRange {
  readonly id: string | null;
  readonly start: number;
  readonly end: number;
}

/** 重装快照前后两份正文的根块对照；位置按块身份换算，不按全文偏移猜。 */
export interface RootBlockTransition {
  readonly previousBlocks: readonly RootBlockRange[];
  readonly nextBlocksById: ReadonlyMap<string, RootBlockRange>;
}

function readRootBlocks(doc: ProseMirrorNode): RootBlockRange[] {
  const blocks: RootBlockRange[] = [];
  doc.forEach((node, start) => {
    const id: unknown = node.attrs.id;
    blocks.push({ id: typeof id === 'string' && id ? id : null, start, end: start + node.nodeSize });
  });
  return blocks;
}

export function createRootBlockTransition(previousDoc: ProseMirrorNode, nextDoc: ProseMirrorNode): RootBlockTransition {
  return {
    previousBlocks: readRootBlocks(previousDoc),
    nextBlocksById: new Map(readRootBlocks(nextDoc).flatMap(block => block.id ? [[block.id, block]] : [])),
  };
}

/** 旧位置落在哪个根块；边界归后一块，文末归最后一块。 */
export function findPreviousRootBlock(transition: RootBlockTransition, position: number): RootBlockRange | null {
  return transition.previousBlocks.find(block => position < block.end) ?? transition.previousBlocks[transition.previousBlocks.length - 1] ?? null;
}

export function findNextRootBlock(transition: RootBlockTransition, previous: RootBlockRange | null): RootBlockRange | null {
  return previous?.id ? transition.nextBlocksById.get(previous.id) ?? null : null;
}

/** 根块边界的新位置：接在旧位置前最近一个仍存在的根块之后，前面的块都没了就是文首。 */
export function mapRootBlockBoundary(transition: RootBlockTransition, position: number): number {
  for (let index = transition.previousBlocks.length - 1; index >= 0; index -= 1) {
    const previous = transition.previousBlocks[index];
    if (!previous || previous.end > position) continue;
    const next = findNextRootBlock(transition, previous);
    if (next) return next.end;
  }
  return 0;
}

/** 选区留在原来的根块里；所在根块已被删除时，落到前一个仍存在的根块末尾。 */
export function mapSelectionByRootBlock(
  transition: RootBlockTransition,
  selection: Selection,
  nextDoc: ProseMirrorNode,
): Selection {
  const ends = [selection.anchor, selection.head].map(position => {
    const previous = findPreviousRootBlock(transition, position);
    const next = findNextRootBlock(transition, previous);
    if (!previous || !next) return null;
    return { position: Math.min(next.start + position - previous.start, next.end), delta: next.start - previous.start };
  });
  const [anchor, head] = ends;
  if (!anchor || !head) {
    const block = findPreviousRootBlock(transition, selection.from);
    const boundary = mapRootBlockBoundary(transition, block?.start ?? 0);
    return Selection.near(nextDoc.resolve(boundary), boundary === 0 ? 1 : -1);
  }
  // 两端平移量相同时按选区自己的书签换算，图片、表格单元格选区才能保持原类型。
  if (anchor.delta === head.delta && anchor.position === selection.anchor + anchor.delta
    && head.position === selection.head + head.delta) {
    return selection.getBookmark().map(StepMap.offset(anchor.delta)).resolve(nextDoc);
  }
  return TextSelection.between(nextDoc.resolve(anchor.position), nextDoc.resolve(head.position));
}
