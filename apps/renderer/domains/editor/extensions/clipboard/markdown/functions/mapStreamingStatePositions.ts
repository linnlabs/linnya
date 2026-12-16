import type { Mappable } from '@tiptap/pm/transform';
import type { StreamingStateSnapshot } from '../StreamingMarkdownCommands';

export function mapStreamingStatePositions(
  state: StreamingStateSnapshot,
  mapping: Mappable,
): StreamingStateSnapshot {
  const context = state.initialBlockContext;
  // 空块起点跟随后侧节点。原块删除后放弃就地填充，避免把相邻块当成原块。
  const empty = context && mapping.mapResult(context.emptyBaseBlockNodePos, 1);
  // 根块结尾留在左侧，用户紧接着在下方插入新段落时，后续正文仍跟随原块。
  return {
    ...state,
    currentInsertPos: state.currentInsertPos === null ? null
      : mapping.map(state.currentInsertPos, context ? 1 : -1),
    initialBlockContext: context && empty && !empty.deleted ? {
      emptyBaseBlockNodePos: empty.pos,
      initialRootBlockEndPos: mapping.map(context.initialRootBlockEndPos, -1),
    } : null,
  };
}
