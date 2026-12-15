/**
 * useAnnotationPanelActions.js
 *
 * 批注面板上的用户操作：编辑、保存、删除、解决/重开、新建确认/取消、调用 AI、离开时收尾。
 *
 * 中文说明：
 * - 批注有两种摆法（正文右侧的列、窄窗格里的段落卡片），两处展示的是同一份 store 里的批注，
 *   操作也必须是同一套；这里从原列组件中拆出，列和卡片都只调用这里；
 * - 布局相关的动作（重叠重算、面板高度失效）只对列有意义，由列组件自己处理，不放进这里。
 * - AI 调用说明：服务函数为 annotationRun.executeAnnotationRun；请求带 ANNOTATION_PROMPT_KEY、
 *   前后文与当前段落；流式文本插入到被批注块之后新建的块中，思考内容由 assistant store 统一显示。
 */
import { ref, inject, nextTick, watch } from 'vue';
import {
  AnnotationState,
  startEditingAnnotation as startEditingAnnotationCommand,
  cancelEditingAnnotation as cancelEditingAnnotationCommand,
  saveEditAnnotation as saveEditAnnotationCommand,
  resolveAnnotation as resolveAnnotationCommand,
  reopenAnnotation as reopenAnnotationCommand
} from '../commands/AnnoStateCommands';
import { deleteAnnotation as deleteAnnotationCommand } from '../commands/AnnoDeleteCommands';
import { cancelCreatingAnnotation, confirmCreatingAnnotation } from '../commands/AnnoCreateCommands';
import highlightState from '../AnnoHighlightState';
import { PositionUtils } from '../../../extensions/position/PositionUtils';
import { getAnnotationStructuredContext } from '../config/contextConfig';
import {
  positionCursorAtBlockEndWithHandshake,
  positionTextSelectionWithHandshake,
} from '../../RenderVirtualization';
import { EDITOR_KEY } from '../../../core/tokens';
import { ANNOTATION_PROMPT_KEY } from '@app/schemas';
import { generateBlockId, generateRootBlockId } from '../../../../../shared/utils/idUtils';
import {
  ANNOTATION_PANEL_POSITION_MANAGER_KEY,
  ANNOTATION_RUNTIME_STORE_KEY,
} from '../definitions/injectionKeys';
import { useAnnotationRunOrchestrator } from '../../../../conversation/assistantActions';

/** 编辑中的批注当前要保存的文字：用户改过就是草稿，没改过就是原文。 */
export function readEditingContent(annotation) {
  return annotation.draftContent ?? annotation.content ?? '';
}

export function useAnnotationPanelActions() {
  const storeProvider = inject(ANNOTATION_RUNTIME_STORE_KEY, ref(null));
  const panelPositionManagerProvider = inject(ANNOTATION_PANEL_POSITION_MANAGER_KEY, ref(null));
  const editor = inject(EDITOR_KEY, ref(null));

  let positionUtils = null;
  watch(editor, (newEditor) => {
    positionUtils = newEditor ? new PositionUtils(newEditor) : null;
  }, { immediate: true });

  async function positionEditorCursorAtBlockEnd(blockId) {
    if (!editor.value || editor.value.isDestroyed) return false;
    const result = await positionCursorAtBlockEndWithHandshake(editor.value, blockId);
    if (!result.ok) {
      console.error(`[AnnotationPanelActions] 定位光标到块 ${blockId} 末尾失败: ${result.reason}`);
    }
    return result.ok;
  }

  // 用键盘（Enter 保存、Esc 取消）结束输入时，光标回到正文该段末尾，方便接着写。
  function returnCursorToBlock(trigger, blockId) {
    if ((trigger !== 'enter' && trigger !== 'esc') || !blockId || !editor.value) return;
    nextTick(() => {
      void positionEditorCursorAtBlockEnd(blockId).catch((e) => {
        console.error(`[AnnotationPanelActions] 定位光标到块 ${blockId} 末尾时出错:`, e);
      });
    });
  }

  const startEditing = (annotationId) => {
    if (!storeProvider.value) return;
    startEditingAnnotationCommand({
      annotationId,
      annotationStore: storeProvider.value,
    });
  };

  const cancelEditing = (payload) => {
    if (!storeProvider.value) return;
    const { annotationId, trigger } = payload;
    cancelEditingAnnotationCommand({
      annotationId,
      annotationStore: storeProvider.value,
    });
    const anno = storeProvider.value.getAnnotationById(annotationId);
    if (trigger === 'esc') returnCursorToBlock('esc', anno?.blockId);
  };

  // 编辑中的文字存进 store 的临时字段：列和卡片切换、虚拟化重挂组件时都不丢。
  const updateEditDraft = ({ annotationId, content }) => {
    storeProvider.value?.updateAnnotation(annotationId, { draftContent: content });
  };

  const saveEdit = (payload) => {
    if (!storeProvider.value || !panelPositionManagerProvider.value) return;
    const { annotationId, content, trigger } = payload;
    const blockId = storeProvider.value.getAnnotationById(annotationId)?.blockId;
    if (!blockId) {
      console.error(`[AnnotationPanelActions] 保存批注失败: 找不到 blockId for annotation ${annotationId}`);
      return;
    }
    saveEditAnnotationCommand({
      annotationId,
      content,
      annotationStore: storeProvider.value,
      blockId,
      panelPositionManager: panelPositionManagerProvider.value
    });
    if (trigger === 'enter') returnCursorToBlock('enter', blockId);
  };

  const deleteAnnotation = (id, blockId) => {
    if (!storeProvider.value || !panelPositionManagerProvider.value || !blockId) return;
    try {
      deleteAnnotationCommand({
        annotationId: id,
        blockId,
        panelPositionManager: panelPositionManagerProvider.value,
        annotationStore: storeProvider.value,
      });
      highlightState.clearPanelHighlight(id, blockId);
      highlightState.clearBlockHighlight(blockId);
    } catch (error) {
      console.error(`[AnnotationPanelActions] 删除批注过程中出错:`, error);
    }
  };

  const resolve = (annotationId) => {
    if (!storeProvider.value) return;
    resolveAnnotationCommand({ annotationId, annotationStore: storeProvider.value });
  };

  const reopen = (annotationId) => {
    if (!storeProvider.value) return;
    reopenAnnotationCommand({ annotationId, annotationStore: storeProvider.value });
  };

  const cancelCreating = (payload) => {
    if (!storeProvider.value || !panelPositionManagerProvider.value) return;
    const { blockId, trigger } = payload;
    cancelCreatingAnnotation({
      blockId,
      annotationStore: storeProvider.value,
      panelPositionManager: panelPositionManagerProvider.value
    });
    if (trigger === 'esc') returnCursorToBlock('esc', blockId);
  };

  const confirmCreating = (payload) => {
    if (!storeProvider.value || !panelPositionManagerProvider.value) return;
    const { blockId, content, trigger } = payload;
    confirmCreatingAnnotation({
      blockId,
      content,
      annotationStore: storeProvider.value,
      panelPositionManager: panelPositionManagerProvider.value
    });
    if (trigger === 'enter') returnCursorToBlock('enter', blockId);
  };

  /**
   * 离开正在写的批注（点到别处、关掉卡片）时的收尾。
   *
   * 中文说明：编辑中的保存当前草稿（原来这里存的是原文，等于丢掉了用户的修改）；
   * 新建中有内容就确认，空的就取消。
   */
  const commitPendingAnnotation = (annotation) => {
    if (annotation.state === AnnotationState.EDITING) {
      const content = readEditingContent(annotation);
      if (content.trim()) {
        saveEdit({ annotationId: annotation.id, content, trigger: 'button' });
      } else {
        cancelEditing({ annotationId: annotation.id, trigger: 'button' });
      }
      return;
    }
    if (annotation.state === AnnotationState.CREATING) {
      if (annotation.content && annotation.content.trim()) {
        confirmCreating({ blockId: annotation.blockId, content: annotation.content, trigger: 'button' });
      } else {
        cancelCreating({ blockId: annotation.blockId, trigger: 'button' });
      }
    }
  };

  async function runAi(annotationId) {
    if (!storeProvider.value || !editor.value || !positionUtils) {
      console.error('[AnnotationPanelActions] AI Action 依赖项未就绪。');
      return;
    }
    const anno = storeProvider.value.getAnnotationById(annotationId);
    if (!anno || !anno.blockId) {
      console.error(`[AnnotationPanelActions] 找不到批注或 blockId: ${annotationId}`);
      return;
    }
    // 编辑中点 AI：按正在写的文字提问，与随后保存的内容一致。
    const annotationContent = anno.state === AnnotationState.EDITING ? readEditingContent(anno) : anno.content;
    const { blockId } = anno;

    const context = await getAnnotationStructuredContext(editor.value, blockId);
    if (!context || !context.current_block_content) {
      console.error(`[AnnotationPanelActions] 获取批注上下文失败。`);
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
      console.error(`[AnnotationPanelActions] AI Action: 找不到目标块: ${blockId}`);
      return;
    }

    const annotationRun = useAnnotationRunOrchestrator();
    annotationRun.executeAnnotationRun({
      prompt: annotationContent,
      mode: 'agent',
      options: {
        promptKey: ANNOTATION_PROMPT_KEY,
        context: { contextBefore, contextAfter },
        current_paragraph: currentBlockContent,
        metadata: { targetPosition: targetRootBlock.pos }
      },
      streamHandlers: {
        onStreamChunk: (textChunk) => {
          if (!editor.value) return;
          try {
            if (insertionPos === -1) {
              const currentTarget = positionUtils.findRootBlockById(blockId);
              if (!currentTarget) {
                console.error(`[AnnotationPanelActions] AI Action: 找不到目标块: ${blockId}`);
                return;
              }
              const targetEndPos = currentTarget.pos + currentTarget.node.nodeSize;
              const newNode = editor.value.state.schema.node('rootBlock', { id: generateRootBlockId() }, [
                editor.value.state.schema.node('baseBlock', { id: generateBlockId(), blockType: 'base' })
              ]);
              editor.value.view.dispatch(editor.value.state.tr.insert(targetEndPos, newNode));
              insertionPos = targetEndPos + 2;
            }
            const tr = editor.value.state.tr.insertText(textChunk, insertionPos);
            editor.value.view.dispatch(tr);
            insertionPos += textChunk.length;
          } catch (e) {
            console.error('[AnnotationPanelActions] 插入内容块时出错:', e);
          }
        },
        onStreamEnd: (success) => {
          if (!success || !editor.value || editor.value.isDestroyed) return;
          nextTick(async () => {
            if (!editor.value || editor.value.isDestroyed || insertionPos === -1) return;
            try {
              // AI 批注可能在大文档 placeholder 邻近创建新块，最终光标必须先走 hydrate 协议。
              const result = await positionTextSelectionWithHandshake(editor.value, insertionPos);
              if (!result.ok) {
                console.warn('[AnnotationPanelActions] AI 插入后光标 hydrate 失败:', result);
              }
            } catch (e) {
              console.error('[AnnotationPanelActions] 设置最终光标位置失败:', e);
            }
          });
        },
        onError: (message, type) => {
          console.error(`[AnnotationPanelActions] AI 任务出错 (${type}):`, message);
        }
      }
    }).catch(error => {
      if (error.name !== 'AbortError') {
        console.error('[AnnotationPanelActions] 调用 executeAnnotationRun 失败:', error);
      }
    });
  }

  return {
    startEditing,
    cancelEditing,
    updateEditDraft,
    saveEdit,
    deleteAnnotation,
    resolve,
    reopen,
    cancelCreating,
    confirmCreating,
    commitPendingAnnotation,
    runAi,
  };
}
