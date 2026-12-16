import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history'
import { STREAMING_PLUGIN_KEY } from '../../../extensions/clipboard/markdown/definitions/streamingPluginKey'
import type { StreamingStateSnapshot } from '../../../extensions/clipboard/markdown/StreamingMarkdownCommands'
import { mapStreamingStatePositions } from '../../../extensions/clipboard/markdown/functions/mapStreamingStatePositions'
import {
  buildStreamRevertTransaction,
  type RecordedWriteStep,
} from '../functions/streamingWriteCheckpoint'

export interface StreamingWriteSession {
  /** 在同步写入窗口内执行 processQueue，窗口内所有文档事务（含插件追加事务）统一归属本次写作。 */
  runInWritingWindow<T>(action: () => T): T
  /** 模型重试撤回正文：撤回已写入步骤、保留用户并发编辑、清空记录并恢复映射后的初始流式状态。 */
  reset(): void
  /** 停止记录并释放编辑器事件监听；写作结束、失败或编辑器销毁时调用，可重复调用。 */
  stop(): void
}

interface EditorTransactionPayload {
  readonly transaction: Transaction
  readonly appendedTransactions: readonly Transaction[]
}

/**
 * 为一次 AI 写作建立步骤记录会话。
 *
 * 归属不靠给单个事务打标记，而是以 processQueue 的同步执行窗口区分：
 * 窗口内由写入触发的所有事务及其 appendTransaction 都记为写作步骤，其余记为用户步骤。
 */
export function createStreamingWriteSession(
  editor: Editor,
  initialStreamingState: StreamingStateSnapshot,
): StreamingWriteSession {
  let recorded: RecordedWriteStep[] = []
  let writingWindowDepth = 0
  let writingWindowChangedDoc = false
  let paused = false
  let stopped = false
  let lastStepWasWriting = false
  let canRebaseHistory = true
  let lastUndoDepth = undoDepth(editor.state)
  let lastRedoDepth = redoDepth(editor.state)
  let currentInitialState = initialStreamingState

  const dispatchCloseHistory = (): void => {
    if (stopped || editor.isDestroyed) return
    editor.view.dispatch(closeHistory(editor.state.tr))
  }

  const onTransaction = ({ transaction, appendedTransactions }: EditorTransactionPayload): void => {
    if (stopped || paused) return
    const allTransactions = [transaction, ...appendedTransactions]
    if (!allTransactions.some(tr => tr.steps.length > 0)) return

    let historyHasEvents = lastUndoDepth > 0
    for (const tr of allTransactions) {
      if (tr.steps.length === 0) continue
      if (tr.getMeta('addToHistory') === false) {
        // 撤销栈为空时 prosemirror-history 会跳过 addMaps，导致栈尾条目数与 recorded 不再一一对齐。
        if (!historyHasEvents) canRebaseHistory = false
      } else {
        historyHasEvents = true
      }
    }

    const nextUndoDepth = undoDepth(editor.state)
    const nextRedoDepth = redoDepth(editor.state)
    if (nextRedoDepth > lastRedoDepth || nextUndoDepth < lastUndoDepth) {
      // 写作期间用户触发了撤销/重做，栈尾已弹出旧事件，撤回时不能再用 recorded.length 对齐 rebase。
      canRebaseHistory = false
    }
    lastUndoDepth = nextUndoDepth
    lastRedoDepth = nextRedoDepth

    const isWriting = writingWindowDepth > 0
    if (isWriting) {
      writingWindowChangedDoc = true
    }

    for (const tr of allTransactions) {
      for (let i = 0; i < tr.steps.length; i += 1) {
        const step = tr.steps[i]
        const docBefore = tr.docs[i]
        recorded.push({
          step,
          invert: step.invert(docBefore),
          isWriting,
        })
        lastStepWasWriting = isWriting
      }
    }
  }

  const stop = (): void => {
    if (stopped) return
    stopped = true
    recorded = []
    editor.off('transaction', onTransaction)
    editor.off('destroy', stop)
  }

  const runInWritingWindow = <T>(action: () => T): T => {
    if (stopped || editor.isDestroyed) {
      return action()
    }
    const isOuterWindow = writingWindowDepth === 0
    if (isOuterWindow) {
      if (!lastStepWasWriting) {
        // 隔离写作步骤与之前的手工输入，防止在 500ms 内合并到同一个撤销组。
        dispatchCloseHistory()
      }
      writingWindowChangedDoc = false
    }

    writingWindowDepth += 1
    try {
      return action()
    } finally {
      writingWindowDepth -= 1
      if (isOuterWindow && writingWindowChangedDoc && !stopped && !editor.isDestroyed) {
        // 隔离本次写作与之后用户的手工输入，撤回写作步骤时不会破坏用户自己的撤销组边界。
        dispatchCloseHistory()
      }
    }
  }

  const reset = (): void => {
    if (stopped || editor.isDestroyed) {
      stop()
      return
    }

    const snapshot = recorded
    const rebaseHistory = canRebaseHistory
    recorded = []
    canRebaseHistory = true
    lastStepWasWriting = false

    const plan = buildStreamRevertTransaction(editor.state, snapshot, { rebaseHistory })
    currentInitialState = mapStreamingStatePositions(currentInitialState, plan.userStepsMapping)

    paused = true
    try {
      const tr = plan.transaction ?? editor.state.tr
      // 撤回文档与恢复映射后的流式状态在同一个事务里原子提交，同时封口历史分组。
      editor.view.dispatch(closeHistory(tr).setMeta(STREAMING_PLUGIN_KEY, currentInitialState))
    } finally {
      paused = false
      if (!editor.isDestroyed) {
        lastUndoDepth = undoDepth(editor.state)
        lastRedoDepth = redoDepth(editor.state)
      }
    }
  }

  editor.on('transaction', onTransaction)
  editor.on('destroy', stop)

  return {
    runInWritingWindow,
    reset,
    stop,
  }
}
