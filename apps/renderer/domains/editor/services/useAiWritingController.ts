import type { Ref } from 'vue'
import type { Editor } from '@tiptap/core'
import { PromptKeys } from '@app/schemas'
import { describeOneShotFailure, streamOneShot } from '@app/model-inference'
import { useNotificationStore } from '@/app/notification'
import { useAiSettingsStore } from '@/shared/stores/aiSettings'
import { initializeNewStreamingParser } from '@/shared/services/markdownService'
import { useAiWritingStore } from '../features/AiWriting/store/aiWritingStore'
import { getWritingStructuredContext } from '../features/AiWriting/config/contextConfig'
import { captureStreamingFollowSelection } from '../extensions/clipboard/markdown/functions/streamingFollowSelection'
import { useStreamingHandlers } from './useStreamingHandlers'

export interface AiWritingControllerOptions {
  editor: Ref<Editor | null>
  uiStore: {
    aiPromptTriggerPos: number | null
    hideAiPrompt: () => void
  }
}

export interface AiPromptData {
  prompt: string
  targetPosition?: number
}

export function useAiWritingController({ editor, uiStore }: AiWritingControllerOptions) {
  async function handleAiPromptSubmit(data: AiPromptData) {
    const target = editor.value
    const triggerPos = uiStore.aiPromptTriggerPos
    if (!target || !data.prompt?.trim() || triggerPos === null || triggerPos < 0) return
    uiStore.hideAiPrompt()

    // 解析器由全应用共用，写作期间暂停自动补全，避免增量写入再次触发生成。
    const aiWriting = useAiWritingStore()
    const aiSettings = useAiSettingsStore()
    aiWriting.setWriting(true)
    aiSettings.setProgrammaticAutocompleteDisabled(true)
    try {
      const { node: root, offset } = target.state.doc.childAfter(triggerPos)
      const block = root?.firstChild
      const empty = block?.type.name === 'baseBlock' && block.content.size === 0
      const rootEnd = root ? offset + root.nodeSize : triggerPos
      // 输入条聚焦不改编辑器选区；提交时这里的选区仍是用户发起写作时的位置。
      const followSelection = captureStreamingFollowSelection(target.state.selection)
      target.commands.setStreamingState({
        isActiveStream: true,
        streamingError: null,
        currentInsertPos: empty ? triggerPos : rootEnd,
        initialBlockContext: empty ? {
          emptyBaseBlockNodePos: offset + 1,
          initialRootBlockEndPos: rootEnd,
        } : null,
        hasProcessedFirstEventYet: false,
        followSelection,
      })

      const { onDelta, finish } = useStreamingHandlers(target)
      let success = false
      try {
        await initializeNewStreamingParser()
        const context = await getWritingStructuredContext(target)
        await streamOneShot(PromptKeys.WRITING, {
          instruction: data.prompt,
          contextBefore: context.context_before ?? '',
          contextAfter: context.context_after ?? '',
        }, { onDelta })
        success = true
      } finally {
        // 断流时末段可能尚在解析器内。只结算一次，不用终态文字重复写入。
        await finish(success)
      }
    } catch (error) {
      console.error('[编辑器] AI 写作请求失败', error)
      useNotificationStore().show(describeOneShotFailure(error), 'error')
    } finally {
      aiSettings.setProgrammaticAutocompleteDisabled(false)
      aiWriting.setWriting(false)
    }
  }

  return { handleAiPromptSubmit }
}
