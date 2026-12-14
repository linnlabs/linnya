import { onNextFrame } from '@linnya/renderer-ui'
import { Extension } from '@tiptap/core'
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
import { positionTextSelectionWithHandshake, scrollEditorToBlock, findRootBlockIdAtDocumentPosition } from '../../RenderVirtualization'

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
    // 直接传入真实 editor 实例，确保虚拟化水合握手查询到同一个 RootBlockRuntimeRegistry。
    if (match.replaceable === false) {
      const blockId = findRootBlockIdAtDocumentPosition(editor, match.from)
      if (blockId) void scrollEditorToBlock(editor, blockId, { select: 'node', focus: shouldFocus })
    } else {
      void positionTextSelectionWithHandshake(editor, match.from, match.to, { focus: shouldFocus })
    }
  })
}

export const FindReplaceExtension = Extension.create({
  name: 'findReplace',

  addOptions() {
    return { store: null }
  },

  addStorage() {
    return { handlerIds: [], cancelScroll: null }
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
      clearSearch: () => ({ state, dispatch }) => {
        this.options.store.reset()
        return clearSearchCommand()(state, dispatch)
      },
    }
  },

  onTransaction({ transaction }) {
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
