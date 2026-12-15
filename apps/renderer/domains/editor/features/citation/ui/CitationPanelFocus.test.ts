// @vitest-environment jsdom

import { Editor } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref, watch } from 'vue'
import { EDITOR_MESSAGE_FALLBACKS, type EditorMessageKey } from '../../../definitions/editorMessageCatalog'
import { registerKnowledgeCitationSearchPort } from '../../../ports/knowledgeCitationSearchPort'
import { createSlashMenuItems } from '../../SlashMenu/definitions/slashMenuItems'
import { useCitationPanelStore } from '../store/useCitationPanelStore'
import CitationPanel from './CitationPanel.vue'

vi.mock('@linnya/renderer-ui', async importOriginal => ({
  ...(await importOriginal<typeof import('@linnya/renderer-ui')>()),
  DraggablePanel: {
    props: { visible: Boolean },
    template: '<div v-show="visible" class="mock-draggable-panel"><slot /></div>',
  },
}))

const navigation = vi.hoisted(() => ({ scope: { currentProjectId: 'project-focus' } }))
vi.mock('@/app/navigation', () => ({ useNavigationScope: () => navigation.scope }))
vi.mock('@/shared/stores/ui', () => ({ useUIStore: () => ({ getEditor: () => null }) }))
vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({
    editorMessage: (key: EditorMessageKey) => EDITOR_MESSAGE_FALLBACKS[key] ?? key,
  }),
}))

const cleanups: Array<() => void> = []
let frameCallbacks: FrameRequestCallback[] = []

async function flushTicksAndAnimationFrames(): Promise<void> {
  await nextTick()
  await nextTick()
  const pending = frameCallbacks
  frameCallbacks = []
  for (const callback of pending) {
    callback(performance.now())
  }
  await nextTick()
  await nextTick()
}

function mountLazyCitationHarness(options: { initialText?: string; knowledgeAvailable?: boolean } = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  navigation.scope = reactive({ currentProjectId: 'project-focus' })

  const available = ref(options.knowledgeAvailable ?? true)
  cleanups.push(registerKnowledgeCitationSearchPort({
    isAvailable: () => available.value,
    listProjectLibraries: async () => [{ id: 'kb-1', name: '知识库 A' }],
    searchLibrary: async () => [],
  }))

  const editorHost = document.createElement('div')
  document.body.append(editorHost)
  const editor = new Editor({
    element: editorHost,
    extensions: [Document, Paragraph, Text],
    editorProps: { handleScrollToSelection: () => true },
    content: `<p>${options.initialText ?? '/引用'}</p>`,
  })

  // 模拟 GlobalModals 的首次按需懒加载：在 store.visible 首次变为 true 时才挂载 CitationPanel。
  const store = useCitationPanelStore()
  const appHost = document.createElement('div')
  document.body.append(appHost)
  const app = createApp({
    setup() {
      const hasOpened = ref(false)
      watch(
        () => store.visible,
        (visible) => {
          if (visible) hasOpened.value = true
        },
        { immediate: true }
      )
      return () => (hasOpened.value ? h(CitationPanel) : null)
    },
  })
  app.use(pinia)
  app.mount(appHost)

  cleanups.push(() => {
    app.unmount()
    editor.destroy()
    appHost.remove()
    editorHost.remove()
  })

  return { editor, store, appHost, editorHost, available }
}

beforeEach(() => {
  frameCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCallbacks.push(cb)
    return frameCallbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('CitationPanel focus management', () => {
  it('从失焦状态点击斜杠菜单“引用”首次懒加载打开面板后，焦点落在搜索框且不会被 rAF 抢回正文', async () => {
    const { editor, appHost } = mountLazyCitationHarness({ initialText: '/引用' })

    // 模拟鼠标点击斜杠菜单项前编辑器已失焦（例如 mousedown 离开 ProseMirror）
    const outsideButton = document.createElement('button')
    document.body.append(outsideButton)
    cleanups.push(() => outsideButton.remove())
    outsideButton.focus()
    expect(editor.isFocused).toBe(false)

    const { items } = createSlashMenuItems((key: EditorMessageKey) => EDITOR_MESSAGE_FALLBACKS[key] ?? key)
    const citationItem = items.find((item) => item.id === 'citation')
    expect(citationItem).toBeDefined()

    await citationItem!.command({ editor, range: { from: 1, to: 4 } })
    await flushTicksAndAnimationFrames()

    expect(editor.state.doc.textContent).toBe('')
    const searchInput = appHost.querySelector<HTMLInputElement>('.search-input')
    expect(searchInput).not.toBeNull()
    expect(document.activeElement).toBe(searchInput)
  })

  it('关闭再打开，以及面板已打开期间焦点移回正文后再次触发“引用”，焦点均回到搜索框', async () => {
    const { editor, store, appHost } = mountLazyCitationHarness({ initialText: '/引用' })
    const { items } = createSlashMenuItems((key: EditorMessageKey) => EDITOR_MESSAGE_FALLBACKS[key] ?? key)
    const citationItem = items.find((item) => item.id === 'citation')!

    await citationItem.command({ editor, range: { from: 1, to: 4 } })
    await flushTicksAndAnimationFrames()
    const searchInput = appHost.querySelector<HTMLInputElement>('.search-input')
    expect(document.activeElement).toBe(searchInput)

    // 关闭后再打开
    store.close()
    await flushTicksAndAnimationFrames()
    editor.view.dom.focus()
    store.open('kb')
    await flushTicksAndAnimationFrames()
    expect(document.activeElement).toBe(searchInput)

    // 面板已打开时把焦点切回编辑器，再从斜杠菜单触发一次
    editor.view.dom.focus()
    expect(document.activeElement).toBe(editor.view.dom)
    await citationItem.command({ editor, range: { from: 1, to: 1 } })
    await flushTicksAndAnimationFrames()
    expect(document.activeElement).toBe(searchInput)
  })

  it('知识库不可用而首次懒加载直接落到网页/手动标签时，自动聚焦首输入框', async () => {
    const { store, appHost } = mountLazyCitationHarness({ knowledgeAvailable: false })

    store.open('kb')
    await flushTicksAndAnimationFrames()

    expect(store.activeTab).toBe('web')
    const urlInput = appHost.querySelector<HTMLInputElement>('input[placeholder="https://example.com/article"]')
    expect(urlInput).not.toBeNull()
    expect(document.activeElement).toBe(urlInput)
  })

  it('焦点在搜索框里按 Esc 关闭面板；拼音选字时按 Esc 只取消候选', async () => {
    const { store, appHost } = mountLazyCitationHarness({ knowledgeAvailable: true })
    store.open('kb')
    await flushTicksAndAnimationFrames()
    const searchInput = appHost.querySelector<HTMLInputElement>('.search-input')!
    expect(document.activeElement).toBe(searchInput)

    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }))
    expect(store.visible).toBe(true)
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(store.visible).toBe(false)
  })
})
