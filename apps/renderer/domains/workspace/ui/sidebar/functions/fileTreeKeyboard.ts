import type {
  FileTreeKeyAction,
  FileTreeKeyInput,
  FileTreeKeyboardNode,
} from '../definitions/fileTreeKeyboard';

/**
 * 整棵树只有一个 Tab 停靠点（roving tabindex）：Tab 进树时落在这里。
 * 优先上次键盘或鼠标停留的节点；它被折叠、删除或被搜索过滤掉时，退到当前选中的文件，再退到第一项。
 */
export function resolveFileTreeRovingNodeId(
  visibleNodes: readonly FileTreeKeyboardNode[],
  focusedNodeId: string | null,
  selectedNodeIds: ReadonlySet<string>,
): string | null {
  if (focusedNodeId !== null && visibleNodes.some(node => node.id === focusedNodeId)) {
    return focusedNodeId;
  }
  const selected = visibleNodes.find(node => selectedNodeIds.has(node.id));
  return (selected ?? visibleNodes[0])?.id ?? null;
}

/**
 * 按键表（WAI-ARIA 树视图）：
 * - 上下：上一项、下一项，到头不循环；Home / End：第一项、最后一项；
 * - 右：收起的目录展开，展开的目录进到第一个子项，文件不动；
 * - 左：展开的目录收起，其余回到父目录，顶层不动；
 * - Enter：与鼠标单击相同；
 * - F2：改名（与菜单里的“重命名”同一个入口）；
 * - Shift+F10 或菜单键：打开“更多”菜单。
 * 带 Cmd / Ctrl / Alt 的组合键不归树处理，留给全局快捷键。
 * 用户 2026-12-13 定：不做首字母跳转（文件名多是中文，按键经过输入法拿不到汉字，侧栏已有“搜索文件”），
 * 不做 Shift+方向键扩展多选和键盘删除（鼠标可用，键盘版的提示与确认方式没有定）。
 */
export function resolveFileTreeKeyAction(
  nodeId: string,
  input: FileTreeKeyInput,
  visibleNodes: readonly FileTreeKeyboardNode[],
): FileTreeKeyAction | null {
  if (input.metaKey || input.ctrlKey || input.altKey) return null;

  const index = visibleNodes.findIndex(node => node.id === nodeId);
  const node = visibleNodes[index];
  if (!node) return null;

  if (input.key === 'ContextMenu' || (input.key === 'F10' && input.shiftKey)) {
    return { kind: 'open-menu', nodeId };
  }
  // Shift 加方向键是扩展多选，这一版不做，也不把它当成普通移动。
  if (input.shiftKey) return null;

  const focus = (target: FileTreeKeyboardNode | undefined): FileTreeKeyAction | null => (
    target && target.id !== nodeId ? { kind: 'focus', nodeId: target.id } : null
  );

  switch (input.key) {
    case 'ArrowDown':
      return focus(visibleNodes[index + 1]);
    case 'ArrowUp':
      return focus(visibleNodes[index - 1]);
    case 'Home':
      return focus(visibleNodes[0]);
    case 'End':
      return focus(visibleNodes[visibleNodes.length - 1]);
    case 'ArrowRight':
      if (!node.isFolder) return null;
      if (!node.isExpanded) return { kind: 'toggle-expanded', nodeId };
      // 展开的空目录没有子项可进，原地不动。
      return visibleNodes[index + 1]?.parentId === nodeId
        ? focus(visibleNodes[index + 1])
        : null;
    case 'ArrowLeft':
      if (node.isFolder && node.isExpanded) return { kind: 'toggle-expanded', nodeId };
      return focus(visibleNodes.find(candidate => candidate.id === node.parentId));
    case 'Enter':
      return { kind: 'activate', nodeId };
    case 'F2':
      return { kind: 'rename', nodeId };
    default:
      return null;
  }
}
