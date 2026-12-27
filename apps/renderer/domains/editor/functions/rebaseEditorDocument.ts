import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUserFacingMessage, type UserFacingMessage } from '@app/schemas';

type DocumentRebaseConflictMessageKey =
  | 'workspace.fileManager.markdown.overlappingEditConflict'
  | 'workspace.fileManager.markdown.concurrentReorderConflict'
  | 'workspace.fileManager.markdown.editedInsertionConflict';

/**
 * 本地草稿与远端基线无法自动合并。`message` 可带块身份等内部编号，只供日志排查；
 * `userMessage` 指向 workspace 文案表里的用户说明，保存和刷新入口都按它显示，不把内部编号露给用户。
 */
export class DocumentRebaseConflictError extends Error {
  readonly userMessage: UserFacingMessage;

  constructor(message: string, key: DocumentRebaseConflictMessageKey) {
    super(message);
    this.name = 'DocumentRebaseConflictError';
    this.userMessage = createUserFacingMessage(key);
  }
}

const OVERLAP_CONFLICT_MESSAGE = '本地编辑与远端修改重叠，已保留本地内容，请先处理冲突。';
const REORDER_CONFLICT_MESSAGE = '文档发生并发重排，已保留本地内容，请先处理冲突。';

function overlapConflict(message = OVERLAP_CONFLICT_MESSAGE): DocumentRebaseConflictError {
  return new DocumentRebaseConflictError(message, 'workspace.fileManager.markdown.overlappingEditConflict');
}

/** 同一值只能由一方改动；两方改成相同值也可合并。冲突必须保留本地草稿并显式报错。 */
function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  if (same(local, base) || same(local, remote)) return remote;
  if (same(remote, base)) return local;
  throw overlapConflict();
}

export function rebaseEditorNode(base: ProseMirrorNode, local: ProseMirrorNode, remote: ProseMirrorNode): ProseMirrorNode {
  if (local.eq(base) || local.eq(remote)) return remote;
  if (remote.eq(base)) return local;
  if (base.type !== local.type || base.type !== remote.type || base.isText ||
      base.childCount !== local.childCount || base.childCount !== remote.childCount) {
    throw overlapConflict();
  }
  const attrs: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(base.attrs), ...Object.keys(local.attrs), ...Object.keys(remote.attrs)])) {
    attrs[key] = mergeValue(base.attrs[key], local.attrs[key], remote.attrs[key]);
  }
  const children: ProseMirrorNode[] = [];
  for (let index = 0; index < base.childCount; index++) {
    children.push(rebaseEditorNode(base.child(index), local.child(index), remote.child(index)));
  }
  const marks = JSON.stringify(local.marks) === JSON.stringify(base.marks) ? remote.marks : local.marks;
  mergeValue(base.marks, local.marks, remote.marks);
  return remote.type.create(attrs, children, marks);
}

function roots(doc: ProseMirrorNode): Map<string, ProseMirrorNode> {
  const result = new Map<string, ProseMirrorNode>();
  doc.forEach(node => {
    const id: unknown = node.attrs.id;
    if (typeof id !== 'string' || !id || result.has(id)) throw new Error('文档块身份缺失或重复');
    result.set(id, node);
  });
  return result;
}

/**
 * 按 rootBlock identity 合并；独立的正文和新增块不互相覆盖。并发重排不猜测意图。
 * 批注在这里只是一个普通属性，两边都改就是冲突；带批注的整篇文档要用批注模块的 `rebaseAnnotatedDocument`。
 */
export function rebaseEditorDocument(base: ProseMirrorNode, local: ProseMirrorNode, remote: ProseMirrorNode): ProseMirrorNode {
  if (local.eq(base) || local.eq(remote)) return remote;
  if (remote.eq(base)) return local;
  const baseRoots = roots(base), localRoots = roots(local), remoteRoots = roots(remote);
  const baselineIds = [...baseRoots.keys()];
  const localOrder = [...localRoots.keys()].filter(id => baseRoots.has(id));
  const remoteOrder = [...remoteRoots.keys()].filter(id => baseRoots.has(id));
  const reordered = (order: string[]) => {
    const present = new Set(order);
    return order.join('\0') !== baselineIds.filter(id => present.has(id)).join('\0');
  };
  if (reordered(localOrder) || reordered(remoteOrder)) {
    throw new DocumentRebaseConflictError(REORDER_CONFLICT_MESSAGE, 'workspace.fileManager.markdown.concurrentReorderConflict');
  }
  const merged = new Map<string, ProseMirrorNode>();
  for (const id of new Set([...baseRoots.keys(), ...localRoots.keys(), ...remoteRoots.keys()])) {
    const before = baseRoots.get(id), left = localRoots.get(id), right = remoteRoots.get(id);
    if (!before) {
      if (left && right && !left.eq(right)) throw overlapConflict(`新增块身份冲突: ${id}`);
      const added = left ?? right;
      if (added) merged.set(id, added);
    } else if (!left || !right) {
      const survivor = left ?? right;
      if (survivor && !survivor.eq(before)) throw overlapConflict(`块删除与编辑冲突: ${id}`);
    } else merged.set(id, rebaseEditorNode(before, left, right));
  }
  const insertions = new Map<string | undefined, string[]>();
  let predecessor: string | undefined;
  for (const id of localRoots.keys()) {
    if (remoteRoots.has(id)) predecessor = id;
    else if (!baseRoots.has(id)) {
      const group = insertions.get(predecessor) ?? [];
      group.push(id);
      insertions.set(predecessor, group);
    }
  }
  const order = [...(insertions.get(undefined) ?? [])];
  for (const id of remoteRoots.keys()) order.push(id, ...(insertions.get(id) ?? []));
  return remote.copy(Fragment.from(order.flatMap(id => {
    const node = merged.get(id);
    return node ? [node] : [];
  })));
}
