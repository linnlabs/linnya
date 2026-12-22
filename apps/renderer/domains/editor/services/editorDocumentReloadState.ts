import type { EditorState, Transaction } from '@tiptap/pm/state'
import { createRootBlockTransition, findNextRootBlock, findPreviousRootBlock, mapSelectionByRootBlock } from '../functions/rootBlockPositions'
import { carryKnownAnnotations } from '../features/Annotation/runtime'
import { STREAMING_PLUGIN_KEY } from '../extensions/clipboard/markdown/definitions/streamingPluginKey'
import { remapStreamingStateAcrossReload } from '../extensions/clipboard/markdown/functions/remapStreamingStateAcrossReload'

/**
 * 同一会话重装快照时接回选区和进行中的写作；首次打开和切换文档不调用。
 * 重装用新的 EditorState 替换正文，不接回的话光标会回到文首，用户接着打的字就落错位置。
 * 见过哪些批注也要接上：剪走的段落重装后才粘贴时，靠它认出是搬动而不是副本。
 */
export function prepareEditorStateForDocumentReload(state: EditorState, previousState: EditorState): EditorState {
  const transition = createRootBlockTransition(previousState.doc, state.doc)
  const tr = state.tr.setSelection(mapSelectionByRootBlock(transition, previousState.selection, state.doc))
  const streaming = STREAMING_PLUGIN_KEY.getState(previousState)
  if (streaming?.isActiveStream) {
    tr.setMeta(STREAMING_PLUGIN_KEY, remapStreamingStateAcrossReload({
      transition,
      previousSelection: previousState.selection,
      nextSelection: tr.selection,
      state: streaming,
    }))
  }
  return state.apply(carryKnownAnnotations(tr, previousState))
}

/**
 * 待处理修订在正文装好之后才显示，同一段里的位置会再挪一次；按重装前显示的内容对准一遍。
 * 段落文字与重装前不同（远端改了，或用户已经接着打字）时，以当前选区为准。
 */
export function alignSelectionAfterProjection(state: EditorState, previousState: EditorState): Transaction | null {
  const transition = createRootBlockTransition(previousState.doc, state.doc)
  const previous = findPreviousRootBlock(transition, previousState.selection.head)
  const next = findNextRootBlock(transition, previous)
  if (!previous || !next) return null
  const before = previousState.doc.textBetween(previous.start, previous.end, '\n', '\ufffc')
  if (before !== state.doc.textBetween(next.start, next.end, '\n', '\ufffc')) return null
  const selection = mapSelectionByRootBlock(transition, previousState.selection, state.doc)
  return selection.eq(state.selection) ? null : state.tr.setSelection(selection).setMeta('addToHistory', false)
}
