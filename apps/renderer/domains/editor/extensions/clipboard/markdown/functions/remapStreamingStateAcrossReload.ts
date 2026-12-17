import type { Selection } from '@tiptap/pm/state'
import {
  findNextRootBlock,
  findPreviousRootBlock,
  mapRootBlockBoundary,
  type RootBlockTransition,
} from '../../../../functions/rootBlockPositions'
import type { StreamingInitialBlockContext, StreamingStateSnapshot } from '../StreamingMarkdownCommands'
import { isStreamingFollowSelectionCurrent } from './streamingFollowSelection'

function mapInitialBlockContext(
  transition: RootBlockTransition,
  context: StreamingInitialBlockContext,
): StreamingInitialBlockContext | null {
  const block = findNextRootBlock(transition, findPreviousRootBlock(transition, context.emptyBaseBlockNodePos))
  return block ? { emptyBaseBlockNodePos: block.start + 1, initialRootBlockEndPos: block.end } : null
}

/** 重装快照会清空插件状态；写作进行中要按根块身份接回，否则后续分片会被当成没有写作而丢弃。 */
export function remapStreamingStateAcrossReload(input: {
  readonly transition: RootBlockTransition
  readonly previousSelection: Selection
  readonly nextSelection: Selection
  readonly state: StreamingStateSnapshot
}): StreamingStateSnapshot {
  const { transition, previousSelection, nextSelection, state } = input
  return {
    ...state,
    currentInsertPos: state.currentInsertPos === null
      ? null
      : mapRootBlockBoundary(transition, state.currentInsertPos),
    initialBlockContext: state.initialBlockContext && mapInitialBlockContext(transition, state.initialBlockContext),
    followSelection: isStreamingFollowSelectionCurrent(previousSelection, state.followSelection)
      ? { anchor: nextSelection.anchor, head: nextSelection.head }
      : null,
  }
}
