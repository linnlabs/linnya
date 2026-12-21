import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { MarkdownRootEditSchema, type MarkdownRootEdit } from '@app/schemas';
import { parseEditorDocumentJson } from '../../../functions/parseEditorDocumentJson';
import { replaceRevisionRoots } from '../../Revision/runtime';
import type { MarkdownSessionSnapshot } from '../definitions/documentSession';

// 窄保存同时传旧块和新块。大块双份请求会撞上传输节点预算，交给整篇合并只传一份正文。
const MAX_ROOT_EDIT_JSON_LENGTH = 128 * 1024;

/** PM 的不可变子树可按引用跳过。结构调整、超预算改写仍交给完整三方合并。 */
export function readRootEdit(
  documentId: string,
  expected: MarkdownSessionSnapshot,
  local: ProseMirrorNode,
): MarkdownRootEdit | null {
  const { baseline } = expected;
  if (baseline.childCount !== local.childCount || !baseline.sameMarkup(local)) return null;
  const edits: MarkdownRootEdit['edits'] = [];
  let totalJsonLength = 2;
  for (let i = 0; i < baseline.childCount; i++) {
    const before = baseline.child(i);
    const after = local.child(i);
    if (before.eq(after)) continue;
    if (before.attrs.id !== after.attrs.id) return null;
    if (totalJsonLength + before.nodeSize + after.nodeSize > MAX_ROOT_EDIT_JSON_LENGTH) return null;
    const entry = {
      rootIndex: i,
      before: before.toJSON(),
      after: after.toJSON(),
    };
    totalJsonLength += JSON.stringify(entry).length + (edits.length ? 1 : 0);
    if (totalJsonLength > MAX_ROOT_EDIT_JSON_LENGTH) return null;
    edits.push(entry);
  }
  if (edits.length === 0) return null;
  return MarkdownRootEditSchema.parse({
    documentId,
    expectedVersionNumber: expected.versionNumber,
    edits,
  });
}

/** 校验并应用落库后的规范根块；全部等价时保留 local 原引用，仅在规范化不同时替换一次。 */
export function applySavedRoots(
  local: ProseMirrorNode,
  edit: MarkdownRootEdit,
  roots: unknown[],
): ProseMirrorNode {
  const parsed = parseEditorDocumentJson({ type: 'doc', content: roots }, local.type.schema);
  if (parsed.childCount !== edit.edits.length) throw new Error('根块保存回执数量不匹配');
  const changedRoots = new Map<string, ProseMirrorNode>();
  edit.edits.forEach(({ rootIndex }, i) => {
    const original = local.child(rootIndex);
    const saved = parsed.child(i);
    const id = original.attrs.id;
    if (typeof id !== 'string' || saved.attrs.id !== id) throw new Error('根块保存回执身份不匹配');
    if (!original.eq(saved)) changedRoots.set(id, saved);
  });
  return replaceRevisionRoots(local, changedRoots);
}
