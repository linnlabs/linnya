import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Selection, TextSelection } from '@tiptap/pm/state'
import type {
  StreamingFollowSelection,
  StreamingInitialBlockContext,
  StreamingStateSnapshot,
} from '../StreamingMarkdownCommands'
import { isStreamingFollowSelectionCurrent } from './streamingFollowSelection'

interface RootBlockRange {
  id: string | null
  start: number
  end: number
}

export interface RemapStreamingStateAcrossReloadInput {
  previousDoc: ProseMirrorNode
  nextDoc: ProseMirrorNode
  previousSelection: Selection
  state: StreamingStateSnapshot
}

export interface RemapStreamingStateAcrossReloadResult {
  snapshot: StreamingStateSnapshot
  selection: Selection | null
}

function readRootBlocks(doc: ProseMirrorNode): RootBlockRange[] {
  const blocks: RootBlockRange[] = []
  doc.forEach((node, offset) => {
    const rawId: unknown = node.attrs.id
    blocks.push({
      id: typeof rawId === 'string' && rawId.length > 0 ? rawId : null,
      start: offset,
      end: offset + node.nodeSize,
    })
  })
  return blocks
}

function indexRootBlocksById(blocks: readonly RootBlockRange[]): Map<string, RootBlockRange> {
  const result = new Map<string, RootBlockRange>()
  for (const block of blocks) {
    if (block.id && !result.has(block.id)) result.set(block.id, block)
  }
  return result
}

/** 旧插入位置前面的根块可能已被远端删除，沿旧文档顺序往前找第一个仍存在的块，接在它后面。 */
function mapInsertPosition(
  previousBlocks: readonly RootBlockRange[],
  nextBlocksById: ReadonlyMap<string, RootBlockRange>,
  position: number,
): number {
  let precedingIndex = -1
  for (let index = 0; index < previousBlocks.length; index += 1) {
    if (previousBlocks[index]!.end <= position) precedingIndex = index
    else break
  }
  for (let index = precedingIndex; index >= 0; index -= 1) {
    const id = previousBlocks[index]!.id
    if (!id) continue
    const nextBlock = nextBlocksById.get(id)
    if (nextBlock) return nextBlock.end
  }
  return 0
}

function mapInitialBlockContext(
  previousBlocks: readonly RootBlockRange[],
  nextBlocksById: ReadonlyMap<string, RootBlockRange>,
  context: StreamingInitialBlockContext,
): StreamingInitialBlockContext | null {
  const previousBlock = previousBlocks.find(
    block => context.emptyBaseBlockNodePos >= block.start && context.emptyBaseBlockNodePos < block.end,
  )
  if (!previousBlock?.id) return null
  const nextBlock = nextBlocksById.get(previousBlock.id)
  if (!nextBlock) return null
  return {
    emptyBaseBlockNodePos: nextBlock.start + 1,
    initialRootBlockEndPos: nextBlock.end,
  }
}

/** 位置落在块边界时归后一块，与 ProseMirror `$pos.index(0)` 的归属一致。 */
function findRootBlockAtPosition(
  blocks: readonly RootBlockRange[],
  position: number,
): RootBlockRange | null {
  if (blocks.length === 0) return null
  if (position >= blocks[blocks.length - 1]!.end) return blocks[blocks.length - 1]!
  return blocks.find(block => position < block.end) ?? null
}

function mapPositionByRootBlock(
  previousBlocks: readonly RootBlockRange[],
  nextBlocksById: ReadonlyMap<string, RootBlockRange>,
  position: number,
): number | null {
  const previousBlock = findRootBlockAtPosition(previousBlocks, position)
  if (!previousBlock?.id) return null
  const nextBlock = nextBlocksById.get(previousBlock.id)
  if (!nextBlock) return null
  const offset = position - previousBlock.start
  return nextBlock.start + Math.min(offset, nextBlock.end - nextBlock.start)
}

function createFollowSelection(
  doc: ProseMirrorNode,
  insertPosition: number,
): { selection: Selection; followSelection: StreamingFollowSelection } {
  // 插入在根块边界；选区落在该边界一侧的有效文本位置，后续写入才仍判定为跟随。
  const selection = Selection.near(doc.resolve(insertPosition), insertPosition === 0 ? 1 : -1)
  return {
    selection,
    followSelection: { anchor: selection.anchor, head: selection.head },
  }
}

export function remapStreamingStateAcrossReload(
  input: RemapStreamingStateAcrossReloadInput,
): RemapStreamingStateAcrossReloadResult | null {
  const { previousDoc, nextDoc, previousSelection, state } = input
  if (!state.isActiveStream) return null

  const previousBlocks = readRootBlocks(previousDoc)
  const nextBlocksById = indexRootBlocksById(readRootBlocks(nextDoc))
  const currentInsertPos = state.currentInsertPos === null
    ? null
    : mapInsertPosition(previousBlocks, nextBlocksById, state.currentInsertPos)
  const initialBlockContext = state.initialBlockContext === null
    ? null
    : mapInitialBlockContext(previousBlocks, nextBlocksById, state.initialBlockContext)

  const wasFollowing = isStreamingFollowSelectionCurrent(previousSelection, state.followSelection)
  if (wasFollowing && currentInsertPos !== null) {
    const { selection, followSelection } = createFollowSelection(nextDoc, currentInsertPos)
    return {
      snapshot: {
        isActiveStream: state.isActiveStream,
        streamingError: state.streamingError,
        currentInsertPos,
        initialBlockContext,
        hasProcessedFirstEventYet: state.hasProcessedFirstEventYet,
        followSelection,
      },
      selection,
    }
  }

  const anchor = mapPositionByRootBlock(previousBlocks, nextBlocksById, previousSelection.anchor)
  const head = mapPositionByRootBlock(previousBlocks, nextBlocksById, previousSelection.head)
  const selection = anchor === null || head === null
    ? null
    : TextSelection.between(nextDoc.resolve(anchor), nextDoc.resolve(head))
  return {
    snapshot: {
      isActiveStream: state.isActiveStream,
      streamingError: state.streamingError,
      currentInsertPos,
      initialBlockContext,
      hasProcessedFirstEventYet: state.hasProcessedFirstEventYet,
      followSelection: null,
    },
    selection,
  }
}
