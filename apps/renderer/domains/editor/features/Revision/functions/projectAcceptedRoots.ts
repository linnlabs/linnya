import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { CanonicalPendingSession, RevisionProjectionEntry } from '../definitions/revision';
import { stripRevisionProjection, stripRevisionRoot } from './revisionProjectionBaseline';

export interface AcceptedRootsInput {
  /** 选区里的顶层根块；首尾可能只是根块的一部分。 */
  readonly roots: readonly ProseMirrorNode[];
  readonly sessions: Readonly<Record<string, CanonicalPendingSession>>;
  readonly projections: ReadonlyMap<string, RevisionProjectionEntry>;
  readonly projectionOnlyRoots: ReadonlyMap<string, ProseMirrorNode>;
  /** 按 id 取文档里的完整根块，用来判断选区是否包含整张表。 */
  readonly readDocumentRoot: (id: string) => ProseMirrorNode | null;
}

export interface AcceptedRoots {
  readonly roots: ProseMirrorNode[];
  /** 选区里按“接受后”写出的待审块数；尚未展开投影的块按屏幕所见原文写出，不计入。 */
  readonly pendingBlocks: number;
}

/**
 * 把选区里的根块换成“接受全部待审修订后”的样子：删掉的字不带，新增的字保留，不留修订标记。
 * 复制给外部应用和 Linnya 内部粘贴共用这一结果：修订标记离开本文档就没有对应的待审记录。
 */
export function projectAcceptedRoots(input: AcceptedRootsInput): AcceptedRoots {
  const roots: ProseMirrorNode[] = [];
  let pendingBlocks = 0;
  for (const root of input.roots) {
    const id = typeof root.attrs.id === 'string' ? root.attrs.id : null;
    // 表格“旧表加新表”显示时的旧表只是对照，不是正文。
    if (id && input.projectionOnlyRoots.has(id)) continue;
    const entry = id ? input.projections.get(id) : undefined;
    if (!id || !entry) { roots.push(root); continue; }
    pendingBlocks += 1;
    if (input.sessions[id]?.operation === 'delete') continue;
    // 只有整张表都在选区里，才能按行列账本去掉删除的行列；选了表的一部分时只剥行内标记。
    const whole = entry.tableStructure && input.readDocumentRoot(id)?.eq(root);
    const accepted = stripRevisionRoot(root, 'preview', whole ? entry.tableStructure : undefined);
    if (accepted) roots.push(accepted);
  }
  return { roots, pendingBlocks };
}

/**
 * 不成整篇的选区（例如表格单元格选区）：删掉标为删除的字、去掉修订标记。没有修订标记时返回 null，交回编辑器默认复制。
 * 只给复制/剪切用，不放进 transformCopied：拖动文字也走那个钩子，会改变拖动的结果。
 */
export function acceptRevisionMarksInSlice(slice: Slice): Slice | null {
  let marked = false;
  slice.content.descendants(node => {
    if (node.marks.some(mark => mark.type.name === 'revisionMark')) marked = true;
    return !marked;
  });
  if (!marked) return null;
  const nodes: ProseMirrorNode[] = [];
  slice.content.forEach(node => {
    const clean = stripRevisionProjection(node, 'preview');
    if (clean) nodes.push(clean);
  });
  return new Slice(Fragment.fromArray(nodes), slice.openStart, slice.openEnd);
}
