// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EDITOR_MESSAGE_CATALOG, EDITOR_MESSAGE_FALLBACKS, type EditorMessageKey } from '../../../../definitions/editorMessageCatalog'
import { useCitationPanelStore } from '../../store/useCitationPanelStore'
import CitationKbTab from './CitationKbTab.vue'

const searchMocks = vi.hoisted(() => ({
  searchInMultipleKbs: vi.fn(),
}))

vi.mock('../../services/citationKbSearchService', () => ({
  searchInMultipleKbs: searchMocks.searchInMultipleKbs,
}))

vi.mock('../../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({
    editorMessage: (key: EditorMessageKey) => EDITOR_MESSAGE_FALLBACKS[key],
  }),
}))

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  vi.clearAllMocks()
})

function mountKbTab() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useCitationPanelStore()
  store.open('kb')

  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(CitationKbTab, { projectId: 'project-1' })
  app.use(pinia)
  app.mount(host)

  cleanups.push(() => {
    app.unmount()
    host.remove()
  })

  const getInput = (): HTMLInputElement => {
    const el = host.querySelector<HTMLInputElement>('.search-input')
    if (!el) throw new Error('Expected .search-input to exist')
    return el
  }

  const getEmptyText = (): string => host.querySelector('.no-results')?.textContent?.trim() ?? ''

  const setQuery = async (value: string) => {
    const input = getInput()
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
  }

  return { store, host, getInput, getEmptyText, setQuery }
}

describe('CitationKbTab empty state', () => {
  it('项目未关联知识库时，输入关键词前后都提示未关联知识库而不是未找到匹配结果', async () => {
    const { getEmptyText, setQuery } = mountKbTab()
    await nextTick()

    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noLinkedKnowledgeBase'])

    await setQuery('探针样例')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noLinkedKnowledgeBase'])
    expect(getEmptyText()).not.toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noResults'])
  })

  it('项目有关联知识库但全部取消勾选时，提示至少选择一个知识库', async () => {
    const { store, getEmptyText, setQuery } = mountKbTab()
    store.setAvailableKbs([{ id: 'kb-1', name: '知识库 A' }])
    store.setSelectedKbIds([])
    await nextTick()

    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.selectKnowledgeBase'])

    await setQuery('探针样例')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.selectKnowledgeBase'])
  })

  it('仅在显式执行搜索且确实无匹配时显示未找到匹配结果，修改关键词或范围后重置提示', async () => {
    searchMocks.searchInMultipleKbs.mockResolvedValueOnce({
      results: [],
      errorsByKbId: {},
    })

    const { store, getInput, getEmptyText, setQuery } = mountKbTab()
    store.setAvailableKbs([
      { id: 'kb-1', name: '知识库 A' },
      { id: 'kb-2', name: '知识库 B' },
    ])
    await nextTick()

    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.startSearch'])

    await setQuery('探针样例')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.pressEnterToSearch'])
    expect(searchMocks.searchInMultipleKbs).not.toHaveBeenCalled()

    // 拼音选字时的回车只上屏，不检索。
    getInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    await nextTick()
    expect(searchMocks.searchInMultipleKbs).not.toHaveBeenCalled()

    getInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => {
      expect(searchMocks.searchInMultipleKbs).toHaveBeenCalledTimes(1)
      expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noResults'])
    })

    // 修改查询词但未重新检索时，不应继续把旧的 0 结果套在新关键词上
    await setQuery('新的关键词')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.pressEnterToSearch'])

    // 切回原词再改勾选范围，同样未对新范围检索
    await setQuery('探针样例')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noResults'])
    store.setSelectedKbIds(['kb-1'])
    await nextTick()
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.pressEnterToSearch'])
  })

  it('关闭再打开面板后清空本地搜索词与上次检索状态', async () => {
    searchMocks.searchInMultipleKbs.mockResolvedValueOnce({
      results: [],
      errorsByKbId: {},
    })

    const { store, getInput, getEmptyText, setQuery } = mountKbTab()
    store.setAvailableKbs([{ id: 'kb-1', name: '知识库 A' }])
    await nextTick()
    await setQuery('旧查询')
    getInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => {
      expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.noResults'])
    })

    store.close()
    await nextTick()
    store.open('kb')
    await nextTick()

    expect(getInput().value).toBe('')
    expect(getEmptyText()).toBe(EDITOR_MESSAGE_FALLBACKS['editor.citation.kb.startSearch'])
  })

  it('为新增空态文案提供完整的中英文词条', () => {
    const keys: EditorMessageKey[] = [
      'editor.citation.kb.pressEnterToSearch',
      'editor.citation.kb.noLinkedKnowledgeBase',
      'editor.citation.kb.selectKnowledgeBase',
    ]
    for (const key of keys) {
      expect(EDITOR_MESSAGE_CATALOG.catalogs['zh-CN']?.[key]).toBeTruthy()
      expect(EDITOR_MESSAGE_CATALOG.catalogs['en-US']?.[key]).toBeTruthy()
    }
  })
})
