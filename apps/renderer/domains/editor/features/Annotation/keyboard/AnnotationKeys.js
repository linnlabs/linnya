/**
 * AnnotationKeys.js
 * 
 * 提供处理批注相关快捷键的函数。
 */

/**
 * 处理创建批注的快捷键。
 * 假设此函数被调用时，正确的快捷键组合 (macOS: Cmd+Option+A, Win/Linux: Ctrl+Alt+M)
 * 已经被 KeyboardRegistry 验证和匹配。
 * @param {object} context - 包含 event, $cursor, editor, getPosUtils, debugLog 等的对象
 * @returns {boolean} - 如果事件被处理则返回 true，否则返回 false
 */
export function handleAnnotationCreate({ event, $cursor, editor, getPosUtils, debugLog }) {
  // 内部的修饰键和特定按键检查可以移除，因为 KeyboardRegistry 已处理
  debugLog('批注创建快捷键触发 (由 KeyboardRegistry 调度)');
  event.preventDefault(); // 阻止默认行为

  if (!$cursor) {
    console.warn('[AnnotationKeys] 没有光标位置，无法创建批注');
    return true; // 阻止默认行为
  }

  const posUtils = getPosUtils();
  const blockInfo = posUtils.getBlockInfoFromPos($cursor.pos);

  if (!blockInfo?.rootBlock?.node.attrs.id) {
    console.error('[AnnotationKeys] 无法获取当前光标的 rootBlock ID');
    return true; // 阻止默认行为
  }

  const rootBlockId = blockInfo.rootBlock.node.attrs.id;

  // 已有批注的段落不在这里拦：创建入口统一决定，列模式下不重复新建，卡片模式下打开该段卡片。
  debugLog(`[AnnotationKeys] 请求为 block ${rootBlockId} 创建批注`);
  editor.emit('requestAnnotationCreate', { blockId: rootBlockId });

  return true; 
} 