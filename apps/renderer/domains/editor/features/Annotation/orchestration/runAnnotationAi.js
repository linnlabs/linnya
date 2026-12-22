import { nextTick } from 'vue';
import { ANNOTATION_PROMPT_KEY } from '@app/schemas';
import { PositionUtils } from '../../../extensions/position/PositionUtils';
import { generateBlockId, generateRootBlockId } from '../../../../../shared/utils/idUtils';
import { useAnnotationRunOrchestrator } from '../../../../conversation/assistantActions';
import { positionTextSelectionWithHandshake } from '../../RenderVirtualization';
import { getAnnotationStructuredContext } from '../config/contextConfig';

/**
 * 按一条评论的内容让 Agent 续写，流式文字插进它所在段落后面的新段落。
 * 卡片上的“AI”按钮已经去掉，现在没有入口；“在评论里 @ Agent”接上后由它替换。
 */
export async function runAnnotationAi(editor, { blockId, content }) {
  const positionUtils = new PositionUtils(editor);

  const context = await getAnnotationStructuredContext(editor, blockId);
  if (!context || !context.current_block_content) {
    console.error(`[runAnnotationAi] 获取批注上下文失败。`);
    return;
  }
  const {
    context_before: contextBefore,
    current_block_content: currentBlockContent,
    context_after: contextAfter
  } = context;

  // 新块只在 AI 真的返回内容时才创建。
  let insertionPos = -1;
  const targetRootBlock = positionUtils.findRootBlockById(blockId);
  if (!targetRootBlock) {
    console.error(`[runAnnotationAi] AI Action: 找不到目标块: ${blockId}`);
    return;
  }

  const annotationRun = useAnnotationRunOrchestrator();
  annotationRun.executeAnnotationRun({
    prompt: content,
    options: {
      promptKey: ANNOTATION_PROMPT_KEY,
      context: { contextBefore, contextAfter },
      current_paragraph: currentBlockContent,
      metadata: { targetPosition: targetRootBlock.pos }
    },
    streamHandlers: {
      onStreamChunk: (textChunk) => {
        if (!editor) return;
        try {
          if (insertionPos === -1) {
            const currentTarget = positionUtils.findRootBlockById(blockId);
            if (!currentTarget) {
              console.error(`[runAnnotationAi] AI Action: 找不到目标块: ${blockId}`);
              return;
            }
            const targetEndPos = currentTarget.pos + currentTarget.node.nodeSize;
            const newNode = editor.state.schema.node('rootBlock', { id: generateRootBlockId() }, [
              editor.state.schema.node('baseBlock', { id: generateBlockId(), blockType: 'base' })
            ]);
            editor.view.dispatch(editor.state.tr.insert(targetEndPos, newNode));
            insertionPos = targetEndPos + 2;
          }
          const tr = editor.state.tr.insertText(textChunk, insertionPos);
          editor.view.dispatch(tr);
          insertionPos += textChunk.length;
        } catch (e) {
          console.error('[runAnnotationAi] 插入内容块时出错:', e);
        }
      },
      onStreamEnd: (success) => {
        if (!success || editor.isDestroyed) return;
        nextTick(async () => {
          if (editor.isDestroyed || insertionPos === -1) return;
          try {
            // AI 批注可能在大文档 placeholder 邻近创建新块，最终光标必须先走 hydrate 协议。
            const result = await positionTextSelectionWithHandshake(editor, insertionPos);
            if (!result.ok) {
              console.warn('[runAnnotationAi] AI 插入后光标 hydrate 失败:', result);
            }
          } catch (e) {
            console.error('[runAnnotationAi] 设置最终光标位置失败:', e);
          }
        });
      },
      onError: (message, type) => {
        console.error(`[runAnnotationAi] AI 任务出错 (${type}):`, message);
      }
    }
  }).catch(error => {
    if (error.name !== 'AbortError') {
      console.error('[runAnnotationAi] 调用 executeAnnotationRun 失败:', error);
    }
  });
}
