import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { STREAMING_PLUGIN_KEY } from '../extensions/clipboard/markdown/definitions/streamingPluginKey'
import { processQueue } from '../extensions/clipboard/markdown/streaming/queueProcessor'
import {
  processChunkWithStreamingParser,
  finalizeStreamingParsing,
} from '../../../shared/services/markdownService'
import { positionTextSelectionWithHandshake } from '../features/RenderVirtualization'

export function useStreamingHandlers(editor: Editor) {
  let parseError: unknown

  function insert(events: unknown[], finalize = false, errorOccurred = false) {
    if (editor.isDestroyed) return
    // 解析期间用户可能改过正文，必须用最新事务映射后的插入位置。
    const state = STREAMING_PLUGIN_KEY.getState(editor.state)
    if (!state?.isActiveStream) return
    return processQueue(editor, state, events, { finalize, errorOccurred })
  }

  function onDelta(text: string) {
    // markdownService 在同一队列中串行解析分片和尾段，收尾前仍可接收下一片。
    void processChunkWithStreamingParser(text).then(events => {
      if (events.length) insert(events)
    }).catch((error: unknown) => { parseError = error })
  }

  async function finish(success: boolean) {
    let tail: unknown[] = []
    try {
      tail = await finalizeStreamingParsing()
    } catch (error) {
      parseError = error
    }
    const position = insert(tail, true, !success || !!parseError)
    // 生成刚结束就接着打字时，手写内容应能单独撤销。
    if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr))
    if (parseError) throw parseError
    if (success && typeof position === 'number') {
      // 返回值是最后一个生成块之后的边界，直接定位会落到下一段开头；向前找才是生成正文的末尾。
      // 末块是图片、图表时没有文字可停，沿用边界定位。
      const end = Selection.findFrom(editor.state.doc.resolve(position), -1)
      await positionTextSelectionWithHandshake(editor, end instanceof TextSelection ? end.head : position)
    }
  }

  return { onDelta, finish }
}
