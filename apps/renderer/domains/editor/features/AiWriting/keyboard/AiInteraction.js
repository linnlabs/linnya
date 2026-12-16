/* src/renderer/extensions/interaction/Keyboard/AiInteraction.js */
/**
 * AiInteraction.js
 * 
 * 提供处理 AI 交互相关快捷键的函数。
 */
import { openAiWritingPrompt } from '../orchestration/openAiWritingPrompt';

/**
 * 处理空 BaseBlock 中的空格键，用于触发 AI Writing。
 * @param {object} context - 包含 view, event, $cursor, getPosUtils, getUIStore, debugLog 等的对象
 * @returns {boolean} - 如果事件被处理则返回 true，否则返回 false
 */
export function handleSpaceForAI({ view, event, $cursor, getPosUtils, getUIStore, debugLog }) {

  if (event.key !== ' ' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
    return false;
  }

  const uiStore = getUIStore();
  if (!uiStore) {
      return false;
  }
  if (uiStore.aiPromptVisible) {
    return false;
  }

  if (!$cursor) {
    return false;
  }

  const posUtils = getPosUtils();
  if (!posUtils) {
    return false;
  }
  const blockInfo = posUtils.getBlockInfoFromPos($cursor.pos);

  if (blockInfo?.contentBlock?.node?.type.name === 'baseBlock' &&
      blockInfo.contentBlock.node.content.size === 0) {

    event.preventDefault();

    const triggerPos = $cursor.pos;
    const rootBlockId = blockInfo.rootBlock?.node.attrs.id;

    if (!rootBlockId) {
      console.error('[AiInteraction Space] 无法获取 RootBlock ID');
      return true;
    }

    const blockElement = document.querySelector(`.root-block-outer[data-id="${rootBlockId}"]`);
    if (!blockElement) {
      console.error(`[AiInteraction Space] 无法找到 ID 为 ${rootBlockId} 的块元素`);
      return true;
    }

    const blockRect = blockElement.getBoundingClientRect();
    const position = {
        top: blockRect.bottom + 5,
    };

    openAiWritingPrompt(uiStore, {
      position,
      targetBlockId: rootBlockId,
      triggerPos: triggerPos
    });

    return true;
  } else {
    return false;
  }
}

/**
 * 判断键盘事件是否命中 AI 写作快捷键（Cmd/Ctrl + J，不含 Shift/Alt）。
 * 大写锁定开启时 event.key 会变为大写 'J'，统一按小写比较，避免快捷键失效；
 * 同时排除 Shift/Alt 组合键，避免误拦开发者工具控制台等系统快捷键。
 *
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function matchesAiWritingShortcut(event) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) {
    return false;
  }
  return typeof event.key === 'string' && event.key.toLowerCase() === 'j';
}

/**
 * 处理 Ctrl/Cmd + J 快捷键，用于在当前块触发 AI Prompt。
 * @param {object} context - 包含 view, event, $cursor, getPosUtils, getUIStore, debugLog 等的对象
 * @returns {boolean} - 如果事件被处理则返回 true，否则返回 false
 */
export function handleCtrlJ({ view, event, $cursor, getPosUtils, getUIStore, debugLog }) {
  if (!matchesAiWritingShortcut(event)) {
    return false;
  }

  if (!$cursor) {
    return false;
  }

  event.preventDefault(); 

  const posUtils = getPosUtils();
  const cursorInfo = posUtils.getCursorInfo();

  if (!cursorInfo?.blockInfo?.rootBlock?.node.attrs.id) {
    console.error('[AiInteraction Ctrl+J] 无法获取当前光标的 rootBlock ID');
    return true; 
  }

  const rootBlockId = cursorInfo.blockInfo.rootBlock.node.attrs.id;
  const blockType = cursorInfo.blockInfo.contentBlock?.node.type.name; 

  const blockElement = document.querySelector(`.root-block-outer[data-id="${rootBlockId}"]`);
  if (!blockElement) {
    console.error(`[AiInteraction Ctrl+J] 无法找到 ID 为 ${rootBlockId} 的块元素`);
    return true;
  }

  const blockRect = blockElement.getBoundingClientRect();
  const position = {
    top: blockRect.bottom + 5, 
  };

  const uiStore = getUIStore();
  openAiWritingPrompt(uiStore, { 
      position, 
      targetBlockId: rootBlockId,
      triggerPos: $cursor.pos 
  }); 

  return true; 
}
