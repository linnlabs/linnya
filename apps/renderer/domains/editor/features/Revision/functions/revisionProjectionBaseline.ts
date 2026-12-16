import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { rebaseEditorNode } from '../../../functions/rebaseEditorDocument';

import type { RevisionProjectionEntry } from '../definitions/revision';
import type { TableRevisionStructure } from '../definitions/tableRevisionStructure';
import { dropTableRevisionStructure } from './tableRevisionStructure';

/** 纯粹移除行内视图标记；结构变换的原始形态由投影账本恢复。 */
export function stripRevisionProjection(node: ProseMirrorNode, mode: 'baseline' | 'preview'): ProseMirrorNode | null {
  const revision = node.marks.find(mark => mark.type.name === 'revisionMark');
  if (revision?.attrs.changeType === (mode === 'baseline' ? 'insert' : 'delete')) return null;
  const children: ProseMirrorNode[] = [];
  node.forEach(child => {
    const clean = stripRevisionProjection(child, mode);
    if (clean) children.push(clean);
  });
  return (node.isLeaf ? node : node.copy(Fragment.from(children)))
    .mark(node.marks.filter(mark => mark.type.name !== 'revisionMark'));
}

/**
 * 剥离一个修订根块的显示投影。表格在原表内显示时先按结构账本整行整列去掉，再剥行内标记：
 * 新增行列里的空格没有文字可挂标记，只靠行内标记还原不出原表的行列。
 */
export function stripRevisionRoot(root: ProseMirrorNode, mode: 'baseline' | 'preview',
  tableStructure?: TableRevisionStructure): ProseMirrorNode | null {
  const table = root.firstChild;
  if (!tableStructure || root.childCount !== 1 || table?.type.name !== 'table') {
    if (tableStructure) throw new Error('修订根块已不是表格，请先处理该修订。');
    return stripRevisionProjection(root, mode);
  }
  return stripRevisionProjection(root.copy(Fragment.from(dropTableRevisionStructure(table, mode, tableStructure))), mode);
}

export function readRevisionBaseline(
  document: ProseMirrorNode,
  projections: ReadonlyMap<string, RevisionProjectionEntry>,
  projectionOnlyRoots: ReadonlyMap<string, ProseMirrorNode>,
): ProseMirrorNode {
  const blocks: ProseMirrorNode[] = [];
  document.forEach(root => {
    const id: unknown = root.attrs.id;
    const history = typeof id === 'string' ? projectionOnlyRoots.get(id) : undefined;
    if (history) {
      if (!root.eq(history)) throw new Error('修订历史投影已被编辑，请先处理该修订。');
      return;
    }
    const entry = typeof id === 'string' ? projections.get(id) : undefined;
    if (!entry) { blocks.push(root); return; }
    if (root.eq(entry.projected)) { blocks.push(entry.baseline); return; }
    const projected = stripRevisionRoot(entry.projected, 'baseline', entry.tableStructure);
    const local = stripRevisionRoot(root, 'baseline', entry.tableStructure);
    if (!projected || !local) throw new Error('修订根块不可作为行内插入或删除');
    // 表格/块类型转换不能靠删 mark 还原；从投影前后差异中只提取用户后来做的编辑。
    blocks.push(rebaseEditorNode(projected, local, entry.baseline));
  });
  return document.copy(Fragment.from(blocks));
}

/**
 * 审阅期间被用户改过的块，接受时按屏幕所见合并：删去标记为删除的字、保留新增的字和用户输入。
 * 提议是按改之前的正文生成的，交给后端整块替换会丢掉用户输入。
 * 删除提议没有合并结果，没改过的块保持后端按提议替换，二者都不在返回值里。
 */
export function mergeEditedAcceptances(
  document: ProseMirrorNode,
  sessions: readonly { readonly blockId: string; readonly operation: string }[],
  projections: ReadonlyMap<string, RevisionProjectionEntry>,
): Map<string, ProseMirrorNode> {
  const roots = new Map<string, ProseMirrorNode>();
  document.forEach(root => { if (typeof root.attrs.id === 'string') roots.set(root.attrs.id, root); });
  const merged = new Map<string, ProseMirrorNode>();
  for (const session of sessions) {
    const entry = projections.get(session.blockId), root = roots.get(session.blockId);
    // 只看正文：批注记在根块属性上，加减批注不算改过正文，仍由后端按提议替换。
    if (session.operation === 'delete' || !entry || !root || root.content.eq(entry.projected.content)) continue;
    const accepted = stripRevisionRoot(root, 'preview', entry.tableStructure);
    if (!accepted) throw new Error('修订根块不可作为行内插入或删除');
    merged.set(session.blockId, accepted);
  }
  return merged;
}

/** 用合并好的根块按 id 覆盖提交基线。 */
export function replaceRevisionRoots(document: ProseMirrorNode, roots: ReadonlyMap<string, ProseMirrorNode>): ProseMirrorNode {
  if (roots.size === 0) return document;
  const blocks: ProseMirrorNode[] = [];
  document.forEach(root => { blocks.push((typeof root.attrs.id === 'string' && roots.get(root.attrs.id)) || root); });
  return document.copy(Fragment.from(blocks));
}
