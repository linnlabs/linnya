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

function isFocusLost() {
  const active = document.activeElement
  return !active || active === document.body || active === document.documentElement
}

export function scheduleInitialEditorFocus({ editor, onComplete }) {
  return setTimeout(() => {
    try {
      const textEntry = findTextEntryOutsideEditor(editor)
      if (!textEntry) {
        focusFirstEditableBlock(editor)
        return
      }
      // 等那个输入框交出焦点：焦点随之丢到页面上（改名提交后输入框被撤下）时再补做初始聚焦，
      // 用户点去了别处就不动。
      textEntry.addEventListener('focusout', () => {
        setTimeout(() => {
          if (isFocusLost()) focusFirstEditableBlock(editor)
        }, 0)
      }, { once: true })
    } finally {
      onComplete?.()
    }
  }, INITIAL_EDITOR_FOCUS_DELAY_MS)
}
