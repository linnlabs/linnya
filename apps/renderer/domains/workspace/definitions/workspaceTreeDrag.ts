import type { WorkspaceTreeDragTypes } from '@linnya/plugin-host-contract/renderer/workspaceRuntime';

/**
 * 文件树拖放写进 DataTransfer 的类型名。条目 id 与文件夹标记是对插件公开的合同（画布靠它们接收拖入），
 * 取值由合同的字面量类型约束；插件经 `@plugin/renderer/workspaceRuntime` 读同一份常量。
 */
export const WORKSPACE_TREE_DRAG_TYPES = {
  itemId: 'application/x-tree-item-id',
  folder: 'application/x-tree-item-folder',
} as const satisfies WorkspaceTreeDragTypes;

/** 条目节点类型只给宿主文件树自己判断落点，不属于插件合同。 */
export const WORKSPACE_TREE_ITEM_TYPE_DRAG_TYPE = 'application/x-tree-item-type';
