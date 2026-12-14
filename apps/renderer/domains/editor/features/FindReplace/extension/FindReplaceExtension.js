import { onNextFrame } from '@linnya/renderer-ui'
import { Extension } from '@tiptap/core'
import { NodeSelection, TextSelection } from 'prosemirror-state'
import {
  clearSearchCommand,
  createFindReplacePlugin,
  findReplacePluginKey,
  getPluginState,
  replaceAllCommand,
  replaceCurrentCommand,
  searchCommand,
  setActiveMatchCommand,
} from '../plugin/findReplacePlugin.js'
import {
  handleCloseFindReplace,
  handleFindNext,
  handleFindPrev,
  handleOpenFindReplace,
} from '../keyboard/FindReplaceKeys.js'
import { SUPPRESS_FLOATING_TOOLBAR_META } from '../../floating-toolbar/FloatingToolbarExtension'
import { positionTextSelectionWithHandshake, scrollEditorToBlock, findRootBlockIdAtDocumentPosition } from '../../RenderVirtualization'

const FIND_REPLACE_SELECTION_META = Object.freeze({
  [SUPPRESS_FLOATING_TOOLBAR_META]: true,
})

function clampDocPosition(doc, pos) {
  return Math.max(0, Math.min(pos, doc.content.size))
}

function captureSelectionOrigin(state) {
  const { selection } = state
  if (selection instanceof NodeSelection) {
    return { kind: 'node', pos: selection.from }
  }
  return { kind: 'text', pos: selection.head }
}

function restoreCollapsedCursorAndFocus(editor, rawPos) {
  if (!editor || editor.isDestroyed || !editor.view || editor.view.isDestroyed) return
  const safePos = clampDocPosition(editor.view.state.doc, rawPos)
  void positionTextSelectionWithHandshake(editor, safePos, safePos, {
    focus: true,
    transactionMeta: FIND_REPLACE_SELECTION_META,
  }).then((result) => {
    if (editor.isDestroyed || !editor.view || editor.view.isDestroyed) return
    if (!result.ok && result.reason === 'no-root-block') {
      const latestState = editor.view.state
      const clamped = clampDocPosition(latestState.doc, rawPos)
      const selection = TextSelection.near(latestState.doc.resolve(clamped))
      editor.view.dispatch(
        latestState.tr
          .setSelection(selection)
          .setMeta(SUPPRESS_FLOATING_TOOLBAR_META, true)
          .scrollIntoView(),
      )
    }
    // 立即将 DOM 焦点同步归还给 ProseMirror，避免 Tiptap focus() 的 rAF 延迟导致关闭后短暂落到 document.body。
    editor.view.focus()
  })
}

function restoreFocusAfterSearchClose(editor, activeMatch, savedOrigin) {
  if (!editor || editor.isDestroyed || !editor.view || editor.view.isDestroyed) return

  // 有当前匹配时：原子块回到该块，普通文本匹配把光标收在匹配词末尾（不保留选中），
  // 既方便用户直接续写而不会误替换匹配词，也不会因非空选区弹出格式气泡。
  if (activeMatch) {
    if (activeMatch.replaceable === false) {
      const blockId = findRootBlockIdAtDocumentPosition(editor, activeMatch.from)
      if (blockId) {
        void scrollEditorToBlock(editor, blockId, {
          select: 'node',
          focus: true,
          transactionMeta: FIND_REPLACE_SELECTION_META,
        }).then(() => {
          if (!editor.isDestroyed && editor.view && !editor.view.isDestroyed) {
            editor.view.focus()
          }
        })
        return
      }
    }
    restoreCollapsedCursorAndFocus(editor, activeMatch.to)
    return
  }

  // 无当前匹配时回到打开查找前的位置。
  if (savedOrigin) {
    if (savedOrigin.kind === 'node') {
      const blockId = findRootBlockIdAtDocumentPosition(editor, savedOrigin.pos)
      if (blockId) {
        void scrollEditorToBlock(editor, blockId, {
          select: 'node',
          focus: true,
          transactionMeta: FIND_REPLACE_SELECTION_META,
        }).then(() => {
          if (!editor.isDestroyed && editor.view && !editor.view.isDestroyed) {
            editor.view.focus()
          }
        })
        return
      }
    }
    restoreCollapsedCursorAndFocus(editor, savedOrigin.pos)
    return
  }

  // 兜底：若找不到匹配与初始位置，收起可能残留的选区并把焦点归还正文。
  const { selection } = editor.view.state
  if (!selection.empty) {
    restoreCollapsedCursorAndFocus(editor, selection.to)
    return
  }
  editor.view.focus()
}

function navigateToMatch(match, editor, storage, options = {}) {
  const view = editor?.view
  if (!match || !editor || editor.isDestroyed || !view || view.isDestroyed) return

  // 仅当调用方来自正文快捷键等需要切回正文的入口时聚焦编辑器；
  // 从查找面板按 Enter / Shift+Enter 或点击上下按钮导航时传 focus: false，避免把焦点从查找框拉回正文。
  const shouldFocus = options.focus !== false
  if (shouldFocus) {
    view.focus()
  }
  storage.cancelScroll?.()
  storage.cancelScroll = onNextFrame(() => {
    storage.cancelScroll = null
    if (editor.isDestroyed || !editor.view || editor.view.isDestroyed) return
    // 直接传入真实 editor 实例，确保虚拟化水合握手查询到同一个 RootBlockRuntimeRegistry；
    // 同时携带抑制标记，区分查找程序化定位与用户主动划选，避免弹出格式气泡。
    if (match.replaceable === false) {
      const blockId = findRootBlockIdAtDocumentPosition(editor, match.from)
      if (blockId) {
        void scrollEditorToBlock(editor, blockId, {
          select: 'node',
          focus: shouldFocus,
          transactionMeta: FIND_REPLACE_SELECTION_META,
        })
      }
    } else {
      void positionTextSelectionWithHandshake(editor, match.from, match.to, {
        focus: shouldFocus,
        transactionMeta: FIND_REPLACE_SELECTION_META,
      })
    }
  })
}

export const FindReplaceExtension = Extension.create({
  name: 'findReplace',

  addOptions() {
    return { store: null }
  },

  addStorage() {
    return { handlerIds: [], cancelScroll: null, originSelection: null, sessionActive: false }
  },

  onCreate() {
    const store = this.options.store
    if (!store) {
      console.warn('[FindReplace] No store provided to extension')
      return
    }

    this.editor.storage.findReplaceStore = store
    const registry = this.editor.storage.keyboardRegistry
    if (!registry) {
      console.warn('[FindReplace] KeyboardRegistry not found in editor.storage')
      return
    }

    const handlers = [
      { keys: 'Mod-F', handler: handleOpenFindReplace, phase: 'pre', priority: 100, id: Symbol('findReplace-open') },
      { keys: 'Mod-G', handler: handleFindNext, phase: 'normal', priority: 50, id: Symbol('findReplace-next') },
      { keys: 'Shift-Mod-G', handler: handleFindPrev, phase: 'normal', priority: 50, id: Symbol('findReplace-prev') },
      { keys: 'Escape', handler: handleCloseFindReplace, phase: 'normal', priority: 60, id: Symbol('findReplace-close') },
    ]
    for (const handler of handlers) registry.register(handler)
    this.storage.handlerIds = handlers.map(handler => handler.id)
  },

  onDestroy() {
    this.storage.cancelScroll?.()
    const registry = this.editor.storage.keyboardRegistry
    if (registry) {
      for (const id of this.storage.handlerIds) registry.unregister(id)
    }
    delete this.editor.storage.findReplaceStore
  },

  addProseMirrorPlugins() {
    return [createFindReplacePlugin(this.options.store)]
  },

  addCommands() {
    return {
      captureSearchOrigin: () => ({ state }) => {
        if (!this.storage.sessionActive) {
          this.storage.originSelection = captureSelectionOrigin(state)
          this.storage.sessionActive = true
        }
        return true
      },
      setActiveMatchIndex: index => ({ state, dispatch }) => setActiveMatchCommand(index)(state, dispatch),
      search: (searchTerm, options = {}) => ({ state, dispatch }) => searchCommand(searchTerm, options)(state, dispatch),
      findNext: (options = {}) => ({ state, dispatch }) => {
        const pluginState = getPluginState(state)
        if (!pluginState || pluginState.matches.length === 0) return false
        if (!dispatch) return true

        const nextIndex = (pluginState.activeIndex + 1) % pluginState.matches.length
        this.options.store.setActiveMatchIndex(nextIndex)
        setActiveMatchCommand(nextIndex)(state, dispatch)
        navigateToMatch(getPluginState(this.editor.state)?.matches[nextIndex], this.editor, this.storage, options)
        return true
      },
      findPrev: (options = {}) => ({ state, dispatch }) => {
        const pluginState = getPluginState(state)
        if (!pluginState || pluginState.matches.length === 0) return false
        if (!dispatch) return true

        const previousIndex = pluginState.activeIndex <= 0
          ? pluginState.matches.length - 1
          : pluginState.activeIndex - 1
        this.options.store.setActiveMatchIndex(previousIndex)
        setActiveMatchCommand(previousIndex)(state, dispatch)
        navigateToMatch(getPluginState(this.editor.state)?.matches[previousIndex], this.editor, this.storage, options)
        return true
      },
      replaceCurrent: replaceTerm => ({ state, dispatch }) => {
        const replaced = replaceCurrentCommand(replaceTerm)(state, dispatch)
        if (replaced) this.options.store.setReplaceTerm(replaceTerm)
        return replaced
      },
      replaceAll: replaceTerm => ({ state, dispatch }) => {
        const replaced = replaceAllCommand(replaceTerm)(state, dispatch)
        if (replaced) {
          this.options.store.setReplaceTerm(replaceTerm)
          this.options.store.reset()
        }
        return replaced
      },
      clearSearch: (options = {}) => ({ state, dispatch }) => {
        if (!dispatch) return true
        this.storage.cancelScroll?.()
        this.storage.cancelScroll = null

        const pluginState = getPluginState(state)
        const activeMatch = pluginState && pluginState.activeIndex >= 0
          ? pluginState.matches[pluginState.activeIndex] ?? null
          : null
        const savedOrigin = this.storage.originSelection
        const hadActiveSession = this.storage.sessionActive
        this.storage.originSelection = null
        this.storage.sessionActive = false

        this.options.store.reset()
        const cleared = clearSearchCommand()(state, dispatch)

        if (options?.restoreFocus && (activeMatch || savedOrigin || hadActiveSession)) {
          restoreFocusAfterSearchClose(this.editor, activeMatch, savedOrigin)
        }
        return cleared
      },
    }
  },

  onTransaction({ transaction }) {
    if (transaction.docChanged && this.storage.originSelection) {
      // 文档因替换等编辑变化时同步映射打开查找前记录的位置，确保关闭回退不会越界或错位。
      this.storage.originSelection = {
        ...this.storage.originSelection,
        pos: transaction.mapping.map(this.storage.originSelection.pos),
      }
    }
    if (!transaction.getMeta(findReplacePluginKey) && !transaction.docChanged) return

    const pluginState = getPluginState(this.editor.state)
    if (!pluginState) return
    if (pluginState.matches !== this.options.store.matches) {
      this.options.store.setMatches(pluginState.matches)
    }
    if (pluginState.activeIndex !== this.options.store.activeMatchIndex) {
      this.options.store.setActiveMatchIndex(pluginState.activeIndex)
    }
  },
})

export function createFindReplaceExtension(store) {
  return FindReplaceExtension.configure({ store })
}
