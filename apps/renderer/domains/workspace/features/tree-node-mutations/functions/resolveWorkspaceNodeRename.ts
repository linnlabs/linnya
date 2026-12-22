export type WorkspaceNodeRename =
  /** 没填内容，或最终名称与原名相同：退出编辑，不写入。 */
  | { readonly kind: 'unchanged' }
  /** 填了内容，但去掉路径分隔符后什么也不剩：留在编辑框里提示。 */
  | { readonly kind: 'empty' }
  | { readonly kind: 'rename'; readonly name: string };

/**
 * 把编辑框里的文字换成真正写入的节点名，再判断要不要改名。
 * 必须先得到最终名称再判空、比较原名：先判断后去分隔符，“ / / ”会漏过判空，把名称写成空格。
 * 路径分隔符不能进名称，否则 VFS 会把一个节点当成多级路径；去掉后两端可能露出空白，所以最后才 trim。
 */
export function resolveWorkspaceNodeRename(input: string, currentName: string): WorkspaceNodeRename {
  const name = input.replace(/[\\/]/g, '').trim();
  if (input.trim() === '' || name === currentName) return { kind: 'unchanged' };
  if (name === '') return { kind: 'empty' };
  return { kind: 'rename', name };
}
