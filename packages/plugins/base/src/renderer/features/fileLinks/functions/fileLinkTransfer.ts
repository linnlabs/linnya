import type { WorkspaceTreeDragTypes } from '@plugin/renderer/workspaceRuntime';

/** 宿主文件树拖出条目的类型名。用合同里的字面量类型对齐：宿主改名会在类型检查时报错。 */
const WORKSPACE_TREE_ITEM: WorkspaceTreeDragTypes['itemId'] = 'application/x-tree-item-id';

/**
 * 拖进来或粘贴的是什么：系统里的文件交给 Host 取路径；项目文件树里的文档也交给 Host，
 * 它会回“没有磁盘上的文件”，我们据此提示用关系列。其他内容（文字、网页图片）不归文件列管。
 */
export function fileTransferSource(types: readonly string[] | undefined): 'files' | 'workspaceTree' | null {
  if (!types) return null;
  if (types.includes(WORKSPACE_TREE_ITEM)) return 'workspaceTree';
  if (types.includes('Files')) return 'files';
  return null;
}
