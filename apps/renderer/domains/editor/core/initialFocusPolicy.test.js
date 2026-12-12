// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'

import {
  countRootBlocksInEditorState,
  findFirstBaseBlockTextSelectionPos,
  focusFirstEditableBlock,
  scheduleInitialEditorFocus,
  INITIAL_EDITOR_FOCUS_DELAY_MS,
} from './initialFocusPolicy'
import {
  resetEditorShellRuntimeForOwner,
  setLargeDocumentShellMode,
  setLargeDocumentShellModeForOwner,
} from '../ui/services/editorFeatureFlags'

const schema = new Schema({
  nodes: {
    doc: { content: 'rootBlock*' },
    rootBlock: {
      group: 'block',
      content: 'baseBlock',
      toDOM: () => ['div', 0],
      parseDOM: [{ tag: 'div' }],
    },
    baseBlock: {
      group: 'block',
      content: 'text*',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    text: { group: 'inline' },
  },
})

function createState(rootBlockCount) {
  const blocks = Array.from({ length: rootBlockCount }, (_, index) =>
    schema.node('rootBlock', null, [
      schema.node('baseBlock', null, schema.text(`block ${index + 1}`)),
    ])
  )
  return EditorState.create({ doc: schema.node('doc', null, blocks), plugins: [] })
}

function createEditorMock(state) {
  const calls = {
    focus: 0,
    setTextSelection: [],
    run: 0,
  }

  const chain = {
    focus() {
      calls.focus += 1
      return chain
    },
    setTextSelection(pos) {
      calls.setTextSelection.push(pos)
      return chain
    },
    run() {
      calls.run += 1
      return true
    },
  }

  return {
    editor: {
      isDestroyed: false,
      state,
      chain: () => chain,
    },
    calls,
  }
}

afterEach(() => {
  setLargeDocumentShellMode(false)
})

describe('initialFocusPolicy', () => {
  it('finds the first editable baseBlock position for small documents', () => {
    const state = createState(3)

    expect(countRootBlocksInEditorState(state)).toBe(3)
    expect(findFirstBaseBlockTextSelectionPos(state)).toBe(2)
  })

  it('keeps initial focus for small documents as a single chained dispatch', () => {
    const { editor, calls } = createEditorMock(createState(3))

    expect(focusFirstEditableBlock(editor)).toBe(true)
    expect(calls.focus).toBe(1)
    expect(calls.setTextSelection).toEqual([2])
    expect(calls.run).toBe(1)
  })

  it('skips initial focus for large documents', () => {
    const { editor, calls } = createEditorMock(createState(1500))

    expect(focusFirstEditableBlock(editor)).toBe(false)
    expect(calls.focus).toBe(0)
    expect(calls.setTextSelection).toEqual([])
    expect(calls.run).toBe(0)
  })

  it('skips initial focus while RootBlock shell mode is active', () => {
    const { editor, calls } = createEditorMock(createState(1))
    setLargeDocumentShellMode(true)
    setLargeDocumentShellModeForOwner(editor, true)

    expect(focusFirstEditableBlock(editor)).toBe(false)
    expect(calls.focus).toBe(0)
    expect(calls.setTextSelection).toEqual([])
    expect(calls.run).toBe(0)

    resetEditorShellRuntimeForOwner(editor)
  })

  it('uses editor-scoped shell runtime instead of the legacy global active flag', () => {
    setLargeDocumentShellMode(true)
    const { editor, calls } = createEditorMock(createState(1))

    expect(focusFirstEditableBlock(editor)).toBe(true)
    expect(calls.focus).toBe(1)
    expect(calls.setTextSelection).toEqual([2])
    expect(calls.run).toBe(1)
  })

  it('不抢编辑器以外正在输入的改名框，改名框交出焦点后再聚焦编辑器', () => {
    // 侧栏新建文档：文件树的改名框先拿到焦点，编辑器约 100ms 后才做初始聚焦，抢走就会按默认名提交。
    vi.useFakeTimers()
    const { editor, calls } = createEditorMock(createState(3))
    editor.view = { dom: document.createElement('div') }
    const renameInput = document.createElement('input')
    document.body.append(editor.view.dom, renameInput)
    renameInput.focus()
    const onComplete = vi.fn()

    scheduleInitialEditorFocus({ editor, onComplete })
    vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS)
    expect(calls.focus).toBe(0)
    expect(onComplete).toHaveBeenCalledTimes(1)

    // 回车提交后改名框被撤下，焦点落到页面上：这时补做初始聚焦。
    renameInput.blur()
    expect(calls.focus).toBe(1)
    expect(calls.setTextSelection).toEqual([2])

    renameInput.remove()
    editor.view.dom.remove()
    vi.useRealTimers()
  })

  it('切走文档后，旧编辑器不再等待改名框归还焦点', () => {
    vi.useFakeTimers()
    const input = document.createElement('input')
    document.body.append(input)
    try {
      input.focus()
      const { editor, calls } = createEditorMock(createState(3))
      const cancel = scheduleInitialEditorFocus({ editor })
      vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS)
      cancel()
      input.blur()
      expect(calls.focus).toBe(0)
    } finally {
      input.remove()
      vi.useRealTimers()
    }
  })

  it('改名框把焦点交给别的控件时不再补做初始聚焦', () => {
    vi.useFakeTimers()
    const { editor, calls } = createEditorMock(createState(3))
    editor.view = { dom: document.createElement('div') }
    const renameInput = document.createElement('input')
    const searchBox = document.createElement('input')
    document.body.append(editor.view.dom, renameInput, searchBox)
    renameInput.focus()

    scheduleInitialEditorFocus({ editor })
    vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS)
    searchBox.focus()
    expect(calls.focus).toBe(0)

    renameInput.remove(); searchBox.remove(); editor.view.dom.remove()
    vi.useRealTimers()
  })

  it('从文件树点开文档时焦点在按钮上，照常聚焦编辑器', () => {
    vi.useFakeTimers()
    const { editor, calls } = createEditorMock(createState(3))
    editor.view = { dom: document.createElement('div') }
    const treeItem = document.createElement('button')
    document.body.append(editor.view.dom, treeItem)
    treeItem.focus()

    scheduleInitialEditorFocus({ editor })
    vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS)
    expect(calls.focus).toBe(1)

    treeItem.remove(); editor.view.dom.remove()
    vi.useRealTimers()
  })
})
