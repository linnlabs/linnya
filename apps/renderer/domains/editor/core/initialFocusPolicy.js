import { createTimer } from '@linnya/renderer-ui'
import { shouldUseRootBlockShellForOwner } from '../ui/services/editorFeatureFlags'

// 与 direct-state / RootBlockShell 的大文档阈值保持一致。
// 这里单独保留在聚焦策略内，避免 editorFactory 反向依赖文档加载服务。
const LARGE_DOCUMENT_FOCUS_ROOT_BLOCK_THRESHOLD = 1500

export const INITIAL_EDITOR_FOCUS_DELAY_MS = 100

export function countRootBlocksInEditorState(state) {
  if (!state?.doc) return 0

  let rootBlockCount = 0
  state.doc.descendants((node) => {
    if (node.type.name === 'rootBlock') {
      rootBlockCount += 1
    }
  })
  return rootBlockCount
}

export function findFirstBaseBlockTextSelectionPos(state) {
  if (!state?.doc) return null

  let firstBlockPos = null
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'baseBlock' && firstBlockPos === null) {
      firstBlockPos = pos
      return false
    }
    return undefined
  })

  return firstBlockPos === null ? null : firstBlockPos + 1
}

export function shouldSkipInitialEditorFocus(editor) {
  if (!editor || editor.isDestroyed || !editor.state) return true
  if (shouldUseRootBlockShellForOwner(editor)) return true

  const rootBlockCount = countRootBlocksInEditorState(editor.state)
  return rootBlockCount >= LARGE_DOCUMENT_FOCUS_ROOT_BLOCK_THRESHOLD
}

/*
 * 打开流程已把视口和光标放到明确位置（回到看过的文档时恢复、点小节引用跳到目标）的编辑器。
 * 首开聚焦在编辑器创建后延时执行，与文档加载、恢复、跳转谁先谁后不固定，所以用标记而不是取消定时器：
 * 先到的首开聚焦照常把光标放到第一段，随后的恢复或跳转再覆盖；后到的首开聚焦看到标记，
 * 只交还焦点，不再挪光标、不滚动，否则会把刚恢复或刚跳到的位置拉回文档开头。
 */
const editorsWithPlacedSelection = new WeakSet()

/** @param {import('@tiptap/core').Editor} editor */
export function keepPlacedSelectionOnInitialFocus(editor) {
  editorsWithPlacedSelection.add(editor)
}

function applyInitialFocus(editor) {
  if (!editorsWithPlacedSelection.has(editor)) {
    focusFirstEditableBlock(editor)
    return
  }
  // ProseMirror 的 focus 带 preventScroll，不派发 transaction，视口保持原样。
  if (!editor.isDestroyed) editor.view.focus()
}

export function focusFirstEditableBlock(editor) {
  if (shouldSkipInitialEditorFocus(editor)) return false

  const selectionPos = findFirstBaseBlockTextSelectionPos(editor.state)
  if (selectionPos === null) return false

  // 使用 chain 合并为一次 dispatch，避免首开阶段连续发两个 selection transaction。
  return editor.chain().focus().setTextSelection(selectionPos).run()
}

/**
 * 焦点是否在编辑器以外的输入框里：用户正在那里打字（例如侧栏新建文档后的改名框），初始聚焦不能把它抢走，
 * 否则改名框一失焦就按默认名提交。按钮、文件树条目等不算，从文件树点开文档照常聚焦编辑器。
 */
function findTextEntryOutsideEditor(editor) {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return null
  if (editor.view?.dom?.contains(active)) return null
  if (active.isContentEditable || active instanceof HTMLTextAreaElement) return active
  if (active instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(active.type)) return active
  return null
}

const NON_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'])

export function scheduleInitialEditorFocus({ editor, onComplete }) {
  const timer = createTimer()
  let stopWaiting
  timer.start(() => {
    try {
      const textEntry = findTextEntryOutsideEditor(editor)
      if (!textEntry) {
        applyInitialFocus(editor)
        return
      }
      // 等那个输入框交出焦点：relatedTarget 为空表示焦点没有交给任何元素（改名提交后输入框被撤下），
      // 这时补做初始聚焦；用户点去了别的输入框或按钮就不动。
      const onFocusOut = event => {
        stopWaiting = undefined
        if (event.relatedTarget === null) applyInitialFocus(editor)
      }
      textEntry.addEventListener('focusout', onFocusOut, { once: true })
      stopWaiting = () => textEntry.removeEventListener('focusout', onFocusOut)
    } finally {
      onComplete?.()
    }
  }, INITIAL_EDITOR_FOCUS_DELAY_MS)

  // 改名框的生命周期独立于正文，销毁编辑器时也要放弃尚未归还的焦点。
  return () => {
    timer.cancel()
    stopWaiting?.()
  }
}
