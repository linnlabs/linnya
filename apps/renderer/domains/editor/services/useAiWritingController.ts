import { isObjectLike } from '@linnya/foundation';
/**
 * AI 写作控制器 Composable
 * 封装 AI 提示提交与编辑器内流式写入逻辑
 */
import type { Ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { PositionUtils } from '../extensions/position/PositionUtils'
import { PromptKeys } from '@app/schemas'
import { describeOneShotFailure, OneShotGenerationError, streamOneShot } from '@app/model-inference'
import { useNotificationStore } from '@/app/notification'
import { useAiSettingsStore } from '@/shared/stores/aiSettings'
import { useAiWritingStore } from '../features/AiWriting/store/aiWritingStore'
import type { StreamingHandlers } from './useStreamingHandlers'
import type { StreamingStateSnapshot } from '../extensions/clipboard/markdown/StreamingMarkdownCommands'
import {
  createStreamingWriteSession,
  type StreamingWriteSession,
} from '../features/AiWriting/orchestration/createStreamingWriteSession'
import type { EditorMessageResolver } from '../definitions/editorMessages'

export interface AiWritingControllerOptions {
  editor: Ref<Editor | null>
  /**
   * UIStore（Pinia）实例。
   *
   * 中文说明：
   * - 这里不直接依赖 `useUIStore()` 的完整类型，避免把 UIStore 的所有字段耦合进来。
   * - 仅声明本 controller 真正需要的最小接口，便于后续演进。
   */
  uiStore: AiWritingUIStore
  handlers: StreamingHandlers
  initializeParser: () => Promise<boolean>
  message: EditorMessageResolver
}

/**
 * AI 写作 controller 使用到的 UIStore 最小能力集合。
 * - 禁止使用 any：必须显式声明我们依赖的字段/方法。
 */
export interface AiWritingUIStore {
  aiPromptTriggerPos: number | null
  hideAiPrompt: () => void
}

export interface AiPromptData {
  prompt: string
  targetPosition?: number
}

/**
 * 仅用于本文件的运行时类型守卫/结构声明。
 * 中文说明：PositionUtils 来自 JS 文件，TS 无法自动推断返回结构；
 * 我们在这里“按实际返回结构”声明最小字段，并通过类型守卫把 unknown 收敛为可用类型。
 */
interface BlockNodeInfo {
  node: {
    type: { name: string }
    content: { size: number }
    nodeSize: number
  }
  pos: number
}

interface BlockInfoFromPos {
  contentBlock: BlockNodeInfo | null
  rootBlock: BlockNodeInfo | null
  // 向后兼容字段（PositionResolver 会同时返回 baseBlock 与 contentBlock）
  baseBlock?: BlockNodeInfo | null
}



function isBlockNodeInfo(value: unknown): value is BlockNodeInfo {
  if (!isObjectLike(value)) return false
  if (typeof value.pos !== 'number') return false
  if (!isObjectLike(value.node)) return false
  if (!isObjectLike(value.node.type)) return false
  if (typeof value.node.type.name !== 'string') return false
  if (!isObjectLike(value.node.content)) return false
  if (typeof value.node.content.size !== 'number') return false
  if (typeof value.node.nodeSize !== 'number') return false
  return true
}

function parseBlockInfoFromPos(value: unknown): BlockInfoFromPos | null {
  if (!isObjectLike(value)) return null

  const contentBlockRaw = value.contentBlock
  const rootBlockRaw = value.rootBlock

  const contentBlock = contentBlockRaw === null ? null : isBlockNodeInfo(contentBlockRaw) ? contentBlockRaw : null
  const rootBlock = rootBlockRaw === null ? null : isBlockNodeInfo(rootBlockRaw) ? rootBlockRaw : null

  // PositionResolver 在未找到块时会返回 { contentBlock: null, rootBlock: null } 或直接返回 null
  if (contentBlock === null && rootBlock === null) {
    return null
  }

  return {
    contentBlock,
    rootBlock,
    baseBlock: undefined,
  }
}

function getErrorMessage(error: unknown, message: EditorMessageResolver): string {
  if (error instanceof Error) return error.message || message('editor.common.unknownError')
  if (typeof error === 'string') return error
  return message('editor.common.unknownError')
}

/**
 * 创建 AI 写作控制器
 */
export function useAiWritingController(options: AiWritingControllerOptions) {
  const { editor, uiStore, handlers, initializeParser, message } = options

  /**
   * 处理 AI 提示提交
   */
  const handleAiPromptSubmit = async (data: AiPromptData) => {
    if (!editor.value || !data.prompt?.trim()) return

    // 获取触发位置
    const triggerPos = uiStore.aiPromptTriggerPos
    if (typeof triggerPos !== 'number' || triggerPos < 0) {
      console.error('[EditorContent] 无效的触发位置:', triggerPos)
      return
    }

    // 隐藏AI提示框
    uiStore.hideAiPrompt()

    // 从提交起就占用写作状态，三个入口据此不再打开输入条；同时暂停自动补全，防止增量写入触发补全。
    const aiWriting = useAiWritingStore()
    const aiSettings = useAiSettingsStore()
    aiWriting.setWriting(true)
    aiSettings.setProgrammaticAutocompleteDisabled(true)
    let streamSteps: Promise<void> = Promise.resolve()
    let streamStarted = false
    let writeSession: StreamingWriteSession | null = null

    // 分片、撤回与收尾按到达顺序一个接一个处理：分片要等解析完才写进文档，
    // 撤回必须排在已到分片之后、重试分片之前，否则作废的文字会在撤回之后才落下。
    // 某一步出错只记日志，后面的收尾照常进行，流式状态不会停在“生成中”。
    const inOrder = (step: () => Promise<void>): void => {
      streamSteps = streamSteps.then(step).catch((error: unknown) => {
        console.error(`[编辑器] AI 写作流式步骤失败: ${getErrorMessage(error, message)}`)
      })
    }

    try {
      // 初始化 WASM StreamingParser
      const initialized = await initializeParser()
      if (!initialized) {
        useNotificationStore().show(describeOneShotFailure(null), 'error')
        return
      }

      // 核心状态初始化：在流开始时设置插件状态
      let initialBlockCtx = null
      let initialInsertPos = triggerPos // 默认初始插入位置为触发位置

      try {
        const posUtils = new PositionUtils(editor.value)
        const blockInfo = parseBlockInfoFromPos(posUtils.getBlockInfoFromPos(triggerPos))

        if (blockInfo) {
          const contentBlock = blockInfo.contentBlock
          const isInEmptyBaseBlock =
            !!contentBlock &&
            contentBlock.node.type.name === 'baseBlock' &&
            contentBlock.node.content.size === 0
          initialBlockCtx = {
            isInEmptyBaseBlock: isInEmptyBaseBlock,
            emptyBaseBlockNodePos: isInEmptyBaseBlock
              ? contentBlock.pos
              : null,
            initialRootBlockPos: blockInfo.rootBlock?.pos,
            initialRootBlockEndPos: blockInfo.rootBlock
              ? blockInfo.rootBlock.pos + blockInfo.rootBlock.node.nodeSize
              : null,
            originalTriggerPos: triggerPos,
          }
          // 如果在空块中，初始插入点应该是空块内部的开始，即光标位置
          initialInsertPos = isInEmptyBaseBlock
            ? triggerPos
            : blockInfo.rootBlock
              ? blockInfo.rootBlock.pos + blockInfo.rootBlock.node.nodeSize
              : triggerPos
        }
      } catch {
        // 保留 initialInsertPos 为 triggerPos
      }

      const streamingState: StreamingStateSnapshot = {
        isActiveStream: true,
        streamingError: null,
        currentInsertPos: initialInsertPos,
        initialBlockContext: initialBlockCtx,
        hasProcessedFirstEventYet: false,
      }
      // 命令 setStreamingState 由 StreamingMarkdown 扩展提供（类型声明在 StreamingMarkdownCommands.ts）
      editor.value.commands.setStreamingState(streamingState)
      // 按步骤记录写作与用户并发编辑；模型重试撤回正文时保留手工修改并重算流式插入位置。
      const session = createStreamingWriteSession(editor.value, streamingState)
      writeSession = session
      streamStarted = true

      // 准备上下文
      const { getWritingStructuredContext } = await import(
        '../features/AiWriting/config/contextConfig'
      )
      const { context_before: contextBefore, context_after: contextAfter } =
        await getWritingStructuredContext(editor.value)

      handlers.onOpen?.()
      handlers.onStreamBegin?.()

      let hasDeltaSinceReset = false
      const finalText = await streamOneShot(
        PromptKeys.WRITING,
        {
          instruction: data.prompt,
          contextBefore: contextBefore ?? '',
          contextAfter: contextAfter ?? '',
        },
        {
          onDelta: (textChunk: string) => {
            hasDeltaSinceReset = true
            inOrder(() => handlers.onTextChunk(textChunk, session))
          },
          onReset: () => {
            hasDeltaSinceReset = false
            inOrder(() => handlers.onTextReset(session))
          },
        },
      )

      // 仅返回终态 result 而无分片时，把最终正文补写入编辑器。
      if (!hasDeltaSinceReset && finalText.length > 0) {
        inOrder(() => handlers.onTextChunk(finalText, session))
      }

      inOrder(async () => {
        await handlers.onStreamEnd(true, undefined, session)
        await handlers.onClose(session)
      })
      await streamSteps
    } catch (error: unknown) {
      console.error(`[编辑器] AI 写作请求失败: ${getErrorMessage(error, message)}`, error)
      const errorMessage = describeOneShotFailure(error)
      useNotificationStore().show(errorMessage, 'error')
      if (streamStarted) {
        const errorCode = error instanceof OneShotGenerationError ? error.code : 'api_error'
        const activeSession = writeSession ?? undefined
        inOrder(async () => {
          await handlers.onError(errorMessage, errorCode, activeSession)
          await handlers.onStreamEnd(false, errorMessage, activeSession)
          await handlers.onClose(activeSession)
        })
        await streamSteps
      }
    } finally {
      writeSession?.stop()
      aiSettings.setProgrammaticAutocompleteDisabled(false)
      aiWriting.setWriting(false)
    }
  }

  return {
    handleAiPromptSubmit,
  }
}
