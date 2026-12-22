import { normalizeWorkspaceNodeName } from '@app/schemas';

export type WorkspaceNodeRename =
  /** 没填内容、没动过，或最终名称与原名相同：退出编辑，不写入。 */
  | { readonly kind: 'unchanged' }
  /** 填了内容，但只有路径分隔符和空白：留在编辑框里提示。 */
  | { readonly kind: 'empty' }
  | { readonly kind: 'rename'; readonly name: string };

/**
 * 把编辑框里的文字换成真正写入的节点名，再判断要不要改名。名称规则与后端写入共用 `normalizeWorkspaceNodeName`。
 * 必须先得到最终名称再判空、比较原名：先判断后处理，“ / / ”会漏过判空。
 * 没动过的文字单独判断：旧文档的原名可能带分隔符，打开编辑框又离开不应悄悄替用户改名。
 */
export function resolveWorkspaceNodeRename(input: string, currentName: string): WorkspaceNodeRename {
  const name = normalizeWorkspaceNodeName(input);
  if (input.trim() === '' || input === currentName || name === currentName) return { kind: 'unchanged' };
  if (name === '') return { kind: 'empty' };
  return { kind: 'rename', name };
}
