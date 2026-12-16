import type { Mappable } from '@tiptap/pm/transform';
import type {
  StreamingInitialBlockContext,
  StreamingStateSnapshot,
} from '../StreamingMarkdownCommands';

function mapInitialBlockContext(
  context: StreamingInitialBlockContext,
  mapping: Mappable,
): StreamingInitialBlockContext {
  let isInEmptyBaseBlock = context.isInEmptyBaseBlock;
  let emptyBaseBlockNodePos = context.emptyBaseBlockNodePos;
  if (emptyBaseBlockNodePos !== null) {
    const mappedEmpty = mapping.mapResult(emptyBaseBlockNodePos, 1);
    if (mappedEmpty.deleted) {
      // 初始空块在写作等待或重试期间被用户删除后，不再按空块就地填充，避免误写入其他块。
      isInEmptyBaseBlock = false;
      emptyBaseBlockNodePos = null;
    } else {
      emptyBaseBlockNodePos = mappedEmpty.pos;
    }
  }

  return {
    isInEmptyBaseBlock,
    emptyBaseBlockNodePos,
    initialRootBlockPos:
      typeof context.initialRootBlockPos === 'number'
        ? mapping.map(context.initialRootBlockPos, 1)
        : context.initialRootBlockPos,
    // 根块结尾位置用左偏向：在块上方或块内输入会跟着后移，在紧邻下方插入新段落时留在原块末尾。
    initialRootBlockEndPos:
      typeof context.initialRootBlockEndPos === 'number'
        ? mapping.map(context.initialRootBlockEndPos, -1)
        : context.initialRootBlockEndPos,
    originalTriggerPos: mapping.map(context.originalTriggerPos, 1),
  };
}

/**
 * 把流式写作状态里的文档位置沿 ProseMirror Mapping 映射。
 *
 * 用于两处：
 * 1) 写作期间用户并发编辑文档时，StreamingMarkdown 插件随事务更新当前插入点与空块上下文；
 * 2) 模型重试撤回正文后，把写作开始时的流式状态沿保留下来的用户步骤映射后再恢复。
 */
export function mapStreamingStatePositions(
  state: StreamingStateSnapshot,
  mapping: Mappable,
): StreamingStateSnapshot {
  if (state.currentInsertPos === null && state.initialBlockContext === null) {
    return state;
  }

  const nextInitialBlockContext = state.initialBlockContext
    ? mapInitialBlockContext(state.initialBlockContext, mapping)
    : null;

  const insertAssoc =
    !state.hasProcessedFirstEventYet && state.initialBlockContext?.isInEmptyBaseBlock
      ? 1
      : -1;

  return {
    ...state,
    currentInsertPos:
      state.currentInsertPos !== null
        ? mapping.map(state.currentInsertPos, insertAssoc)
        : null,
    initialBlockContext: nextInitialBlockContext,
  };
}
