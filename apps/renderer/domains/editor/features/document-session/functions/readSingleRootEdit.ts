import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { MarkdownRootEditSchema, type MarkdownRootEdit } from '@app/schemas';
import type { MarkdownSessionSnapshot } from '../definitions/documentSession';

// 窄保存同时传旧块和新块。大块双份请求会撞上传输节点预算，交给整篇合并只传一份正文。
const MAX_SINGLE_ROOT_EDIT_JSON_LENGTH = 128 * 1024;

/** PM 的不可变子树可按引用跳过。结构调整、多处改写仍交给完整三方合并。 */
export function readSingleRootEdit(
  documentId: string, expected: MarkdownSessionSnapshot, local: ProseMirrorNode,
): MarkdownRootEdit | null {
  const { baseline } = expected;
  if (baseline.childCount !== local.childCount || !baseline.sameMarkup(local)) return null;
  let rootIndex = -1;
  for (let i = 0; i < baseline.childCount; i++) {
    const before = baseline.child(i);
    const after = local.child(i);
    if (before.eq(after)) continue;
    if (rootIndex !== -1 || before.attrs.id !== after.attrs.id) return null;
    rootIndex = i;
  }
  if (rootIndex === -1) return null;
  const before = baseline.child(rootIndex);
  const after = local.child(rootIndex);
  if (before.nodeSize + after.nodeSize > MAX_SINGLE_ROOT_EDIT_JSON_LENGTH) return null;
  const beforeJson = before.toJSON();
  const afterJson = after.toJSON();
  if (JSON.stringify(beforeJson).length + JSON.stringify(afterJson).length > MAX_SINGLE_ROOT_EDIT_JSON_LENGTH) return null;
  return MarkdownRootEditSchema.parse({
    documentId, expectedVersionNumber: expected.versionNumber, rootIndex,
    before: beforeJson, after: afterJson,
  });
}
