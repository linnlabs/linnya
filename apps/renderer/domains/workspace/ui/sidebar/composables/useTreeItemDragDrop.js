/**
 * TreeItem 拖放逻辑 Composable
 * 
 * 职责：
 * - 管理单个树项目的拖放状态
 * - 处理拖放事件（dragstart, dragend, dragover, dragleave, drop）
 * - 与 UI Store 同步拖放高亮状态
 * - 执行文件/文件夹移动操作
 */

import { ref, computed, inject } from 'vue';
import { useUIStore } from '../../../../../shared/stores/ui';
import { useWorkspaceTree } from '../../../tree';
import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import { useWorkspaceLocalization } from '../../useWorkspaceLocalization';
import { useFileTreeKeyboardItem } from './useFileTreeKeyboard';
import { resolveWorkspaceOperationFailure } from '@/domains/workspace/functions/resolveWorkspaceOperationFailure';
import {
  WORKSPACE_TREE_DRAG_TYPES,
  WORKSPACE_TREE_ITEM_TYPE_DRAG_TYPE,
} from '@/domains/workspace/definitions/workspaceTreeDrag';

export function useTreeItemDragDrop(props, isRenaming, notificationStore) {
  const uiStore = useUIStore();
  const treeStore = useWorkspaceTree();
  const { workspaceMessage } = useWorkspaceLocalization();
  const keyboard = useFileTreeKeyboardItem();
  
  // 从父组件注入的重置函数
  const resetDragStates = inject('resetDragStates', null);
  
  // 本地拖放状态
  const isDragging = ref(false);
  
  // 计算属性：当前项目是否被拖放悬停
  const isDragOver = computed(() => uiStore.draggedOverItemId === props.node.id);
  
  /**
   * 拖动开始
   */
  const handleDragStart = (event) => {
    if (isRenaming.value || props.node.isVirtual) {
      event.preventDefault();
      return;
    }
    
    isDragging.value = true;
    // 按住后先滚动再拖，浏览器拖起的是指针下的另一行，它没拿到过焦点。登记后拖动途中不会被卸载，才收得到 dragend。
    keyboard.noteFocused(props.node.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(WORKSPACE_TREE_DRAG_TYPES.itemId, props.node.id);
    event.dataTransfer.setData(WORKSPACE_TREE_ITEM_TYPE_DRAG_TYPE, props.node.type);
    // 拖动途中接收方只能看到类型名、读不到值；文件夹单独打一个类型标记，画布等接收方才能在悬停时就拒绝。
    if (props.node.type === 'folder') event.dataTransfer.setData(WORKSPACE_TREE_DRAG_TYPES.folder, '1');
    console.log(`[TreeItem] 开始拖动: ${props.node.name} (ID: ${props.node.id})`);
  };
  
  /**
   * 拖动结束
   * 关键：无论拖放是否成功，这个事件都会触发
   */
  const handleDragEnd = () => {
    isDragging.value = false;
    
    // 全局重置拖放悬停状态
    uiStore.setDraggedOverItemId(null);
    
    // 重置父组件（Sidebar）的拖放状态
    if (resetDragStates) {
      resetDragStates();
    }
    
    console.log(`[TreeItem] 拖动结束，已重置所有拖放状态`);
  };
  
  /**
   * 拖动悬停
   * 接收方是 dropFolder：离这一行最近的真实目录，含这一行自己。
   * 没有时不处理，让事件冒泡到侧栏的项目根目录。
   */
  const handleDragOver = (event) => {
    const folder = props.dropFolder;
    if (!folder) return;
    
    // 接受拖放：设置全局高亮状态
    event.dataTransfer.dropEffect = 'move';
    uiStore.setDraggedOverItemId(folder.id);
    
    // 已有目录接收，不再冒泡到项目根目录
    event.stopPropagation();
  };
  
  /**
   * 拖动离开
   */
  const handleDragLeave = (event) => {
    // 确保只在真正离开元素时取消高亮
    if (!event.currentTarget.contains(event.relatedTarget)) {
      uiStore.setDraggedOverItemId(null);
    }
  };
  
  /**
   * 放下：移动到 dropFolder；顶层文件没有接收目录，冒泡到项目根目录处理。
   */
  const handleDrop = async (event) => {
    const folder = props.dropFolder;
    if (!folder) return;
    
    // 关键：立即阻止事件冒泡，防止项目根目录重复处理
    event.stopPropagation();
    
    // 立即重置拖放高亮状态
    uiStore.setDraggedOverItemId(null);
    
    const draggedId = event.dataTransfer.getData(WORKSPACE_TREE_DRAG_TYPES.itemId);
    const draggedType = event.dataTransfer.getData(WORKSPACE_TREE_ITEM_TYPE_DRAG_TYPE);
    
    if (!draggedId) {
      console.warn('[TreeItem] 没有拖动节点 ID 数据');
      return;
    }
    
    // 防止拖动到自己
    if (draggedId === folder.id) {
      console.log('[TreeItem] 不能将项目移动到自己');
      return;
    }
    
    // 防止将文件夹拖动到自己的子文件夹中
    if (draggedType === 'folder') {
      // 检查目标目录是否是被拖动项(draggedId)的后代
      const isMovingIntoDescendant = treeStore.isDescendant(draggedId, folder.id);
      if (isMovingIntoDescendant) {
        notificationStore.show(workspaceMessage('workspace.sidebar.node.moveIntoDescendantBlocked'), 'error');
        return;
      }
    }
    
    console.log(`[TreeItem] 拖放: ${draggedId} -> ${folder.id}`);
    
    try {
      // 1. 先找到被拖动节点，记录它的原父节点ID
      const draggedNode = treeStore.findNodeById(draggedId);
      console.log(`[TreeItem] 找到被拖动节点:`, draggedNode);
      
      if (!draggedNode) {
        throw new Error(`拖动节点 ${draggedId} 在前端树中找不到`);
      }
      
      const oldParentId = draggedNode.parentId;
      console.log(`[TreeItem] 原父节点ID: ${oldParentId}, 新父节点ID: ${folder.id}`);
      
      // 2. 执行移动操作
      console.log(`[TreeItem] 准备调用后端 move-node...`);
      const result = await workspaceGateway['move-node']({
        nodeId: draggedId,
        newParentId: folder.id,
      });
      console.log(`[TreeItem] 后端返回结果:`, result);

      if (result.success) {
        // 中文说明：提交后的树刷新由 workspace.node.moved mutation 统一驱动，
        // 这里再次刷新会让一次拖拽产生两轮数据库加载。
        console.log('[TreeItem] 移动成功，等待 mutation 刷新文件树');
      } else {
        notificationStore.show(resolveWorkspaceOperationFailure(
          result,
          workspaceMessage,
          'workspace.sidebar.node.moveFailed'
        ), 'error');
      }
    } catch (error) {
      console.error(`[TreeItem] 移动失败:`, error);
      notificationStore.show(workspaceMessage('workspace.sidebar.node.moveFailed'), 'error');
    }
  };
  
  return {
    isDragging,
    isDragOver,
    handleDragStart,
    handleDragEnd,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}
