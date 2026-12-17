import type { EditorState } from '@tiptap/pm/state'
import { STREAMING_PLUGIN_KEY } from '../extensions/clipboard/markdown/definitions/streamingPluginKey'
import { remapStreamingStateAcrossReload } from '../extensions/clipboard/markdown/functions/remapStreamingStateAcrossReload'

/** 同一会话重装文档快照时，按根块身份接上仍在进行的编辑器插件状态；首次打开和切换文档不调用。 */
export function prepareEditorStateForDocumentReload(
  state: EditorState,
  previousState: EditorState,
): EditorState {
  const previousStreaming = STREAMING_PLUGIN_KEY.getState(previousState)
  if (!previousStreaming?.isActiveStream) return state
  const remapped = remapStreamingStateAcrossReload({
    previousDoc: previousState.doc,
    nextDoc: state.doc,
    previousSelection: previousState.selection,
    state: previousStreaming,
  })
  if (!remapped) return state
  const tr = state.tr.setMeta(STREAMING_PLUGIN_KEY, remapped.snapshot)
  if (remapped.selection) tr.setSelection(remapped.selection)
  return state.apply(tr)
}
