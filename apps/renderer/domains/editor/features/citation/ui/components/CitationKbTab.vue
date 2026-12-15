<template>
  <div class="citation-kb-tab">
    <!-- KB 范围选择 -->
    <div class="kb-scope-section">
      <div class="section-label">{{ editorMessage('editor.citation.kb.searchScope') }}</div>
      <div class="kb-checkboxes">
        <template v-if="store.availableKbs.length === 0">
          <div class="no-kbs-hint">
            {{ editorMessage('editor.citation.kb.noProjectKnowledgeBases') }}
          </div>
        </template>
        <template v-else>
          <CustomCheckbox
            v-for="kb in store.availableKbs"
            :key="kb.id"
            :model-value="store.selectedKbIds"
            :value="kb.id"
            @update:model-value="store.setSelectedKbIds($event as string[])"
          >
            <span class="kb-name"><MiddleTruncateText :text="kb.name" /></span>
          </CustomCheckbox>
        </template>
      </div>
    </div>

    <!-- 搜索输入 -->
    <div class="search-section">
      <input
        ref="searchInputRef"
        v-model="localQuery"
        type="text"
        class="search-input"
        :placeholder="editorMessage('editor.citation.kb.searchPlaceholder')"
        @keydown.enter="handleSearchEnter"
      />
      <BaseButton
        variant="primary"
        size="md"
        :disabled="!canSearch || store.kbLoading"
        @click="handleSearch"
      >
        {{ store.kbLoading ? editorMessage('editor.citation.kb.searching') : editorMessage('editor.citation.kb.search') }}
      </BaseButton>
    </div>

    <!-- 错误提示 -->
    <div v-if="store.hasKbErrors" class="error-section">
      <div
        v-for="(error, kbId) in store.kbErrorByKbId"
        :key="kbId"
        class="error-item"
      >
        <span class="error-kb">{{ getKbName(kbId as string) }}:</span>
        <span class="error-msg">{{ error }}</span>
      </div>
    </div>

    <!-- 搜索结果 -->
    <div class="results-section">
      <!-- 有库检索失败时不写“没有匹配”：失败原因已在上方，再写“没有匹配”会让人以为检索成功、只是没找到。 -->
      <template v-if="store.kbResults.length === 0 && !store.kbLoading && !store.hasKbErrors">
        <div class="no-results">
          {{ emptyStateMessage }}
        </div>
      </template>
      <template v-else>
        <div
          v-for="item in store.kbResults"
          :key="`${item.docId}-${item.blockId || ''}`"
          class="result-item"
          :class="{ selected: isSelected(item) }"
          @click="handleSelectResult(item)"
        >
          <div class="result-header">
            <span class="result-title"><MiddleTruncateText :text="item.docTitle" /></span>
            <span class="result-kb-badge">{{ item.kbName }}</span>
          </div>
          <div class="result-snippet">{{ item.snippet }}</div>
          <div class="result-meta">
            <span v-if="item.page" class="result-page">
              {{ formatCitationPageLabel(item.page, editorMessage) }}
            </span>
          </div>
        </div>
      </template>
    </div>

    <!-- 插入按钮 -->
    <div class="action-section">
      <BaseButton
        variant="primary"
        size="md"
        :disabled="!store.canInsertKbCitation"
        @click="handleInsert"
      >
        {{ formatCitationKbInsertLabel(store.selectedKbResults.length, editorMessage) }}
      </BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { MiddleTruncateText } from '@linnya/renderer-ui';
/**
 * @file citation/ui/components/CitationKbTab.vue
 * @description KB 搜索与选择 Tab 组件（Phase 2）
 *
 * 职责：
 * - 展示 KB 范围多选
 * - 提供搜索输入
 * - 展示搜索结果列表
 * - 处理结果选择与插入
 */

import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useCitationPanelStore } from '../../store/useCitationPanelStore'
import { searchInMultipleKbs, type CitationKbSearchItem } from '../../services/citationKbSearchService'
import { BaseButton, CustomCheckbox } from '@linnya/renderer-ui'
import { useEditorLocalization } from '../../../../ui/useEditorLocalization'
import {
  formatCitationKbInsertLabel,
  formatCitationPageLabel,
} from '../../functions/citationPresentation'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{
  insert: [items: CitationKbSearchItem[]]
}>()

const store = useCitationPanelStore()
const { editorMessage } = useEditorLocalization()
const searchInputRef = ref<HTMLInputElement | null>(null)

// 本地搜索关键词（与 store 同步）
const localQuery = ref('')

// 记录最近一次实际完成且无错误的检索条件，避免“未关联库/未勾选库/尚未点击搜索”时误报未找到匹配结果。
const lastExecutedSearch = ref<{ query: string; kbIdsKey: string } | null>(null)

const currentKbIdsKey = computed(() => [...store.selectedKbIds].sort().join('\0'))

const hasExecutedCurrentSearch = computed(() => {
  const last = lastExecutedSearch.value
  const query = localQuery.value.trim()
  return (
    last !== null &&
    query.length > 0 &&
    last.query === query &&
    last.kbIdsKey === currentKbIdsKey.value
  )
})

const emptyStateMessage = computed(() => {
  if (store.availableKbs.length === 0) {
    return editorMessage('editor.citation.kb.noLinkedKnowledgeBase')
  }
  if (store.selectedKbIds.length === 0) {
    return editorMessage('editor.citation.kb.selectKnowledgeBase')
  }
  if (hasExecutedCurrentSearch.value) {
    return editorMessage('editor.citation.kb.noResults')
  }
  if (localQuery.value.trim().length > 0) {
    return editorMessage('editor.citation.kb.pressEnterToSearch')
  }
  return editorMessage('editor.citation.kb.startSearch')
})

// 是否可以搜索
const canSearch = computed(() => {
  return (
    localQuery.value.trim().length > 0 &&
    store.selectedKbIds.length > 0
  )
})

function focusSearchInput() {
  searchInputRef.value?.focus()
}

// 面板首次按需懒加载挂载时 store.visible 已为 true，需在 onMounted 立即聚焦搜索框；
// 后续显隐、切 Tab 或面板已打开期间再次触发打开，由 post watcher 在 v-show 生效后聚焦。
onMounted(() => {
  if (store.visible && store.activeTab === 'kb') {
    focusSearchInput()
  }
})

watch(
  [() => store.visible, () => store.activeTab, () => store.focusRequestVersion],
  ([visible, activeTab]) => {
    if (visible && activeTab === 'kb') {
      focusSearchInput()
    }
  },
  { flush: 'post' }
)

// 同步本地 query 到 store
watch(localQuery, (query) => {
  store.setKbQuery(query)
})

// ============ 搜索处理 ============
let searchController: AbortController | null = null
function cancelSearch() {
  searchController?.abort()
  searchController = null
}
onUnmounted(cancelSearch)
watch(() => store.visible, (visible) => {
  if (!visible) {
    cancelSearch()
    localQuery.value = ''
    lastExecutedSearch.value = null
  }
})


/**
 * 实际执行搜索（点击按钮/回车等“显式触发”应当立即执行，不做防抖）
 */
async function runSearch() {
  if (!canSearch.value) return

  cancelSearch()
  const controller = new AbortController()
  searchController = controller
  const projectId = props.projectId
  const submittedQuery = localQuery.value.trim()
  const submittedKbIdsKey = currentKbIdsKey.value
  lastExecutedSearch.value = null
  store.setKbLoading(true)
  store.clearKbErrors()
  store.clearKbResultSelection()

  try {
    // 构建 kbIdToName 映射
    const kbIdToName: Record<string, string> = {}
    for (const kb of store.availableKbs) {
      kbIdToName[kb.id] = kb.name
    }

    const result = await searchInMultipleKbs({
      projectId,
      signal: controller.signal,
      kbIds: [...store.selectedKbIds],
      kbIdToName,
      query: submittedQuery,
      editorMessage,
      topKPerKb: 5,
      topKFinal: 15,
    })

    controller.signal.throwIfAborted()
    store.setKbResults(result.results)

    // 设置错误信息
    const errorEntries = Object.entries(result.errorsByKbId)
    for (const [kbId, error] of errorEntries) {
      store.setKbError(kbId, error)
    }
    if (errorEntries.length === 0) {
      lastExecutedSearch.value = { query: submittedQuery, kbIdsKey: submittedKbIdsKey }
    }
  } catch (error) {
    if (controller.signal.aborted) return
    console.error('[CitationKbTab] 搜索失败:', error)
    lastExecutedSearch.value = null
    store.setKbResults([])
    store.setKbError(
      'search',
      error instanceof Error ? error.message : editorMessage('editor.citation.kb.searchFailed')
    )
  } finally {
    if (searchController === controller) {
      searchController = null
      store.setKbLoading(false)
    }
  }
}

function handleSearchEnter(event: KeyboardEvent) {
  // 拼音选字时按回车是上屏，这时组字中的文字还没写进查询词。
  if (event.isComposing) return
  handleSearch()
}

function handleSearch() {
  if (canSearch.value) {
    // 中文说明：点击按钮/回车属于用户显式触发，应当立即搜索
    void runSearch()
  }
}

// ============ 结果选择 ============

function isSelected(item: CitationKbSearchItem): boolean {
  return store.selectedKbResults.some(
    (r) => r.docId === item.docId && r.blockId === item.blockId
  )
}

function handleSelectResult(item: CitationKbSearchItem) {
  store.toggleKbResultSelection(item)
}

function handleInsert() {
  if (store.selectedKbResults.length > 0) {
    emit('insert', store.selectedKbResults)
  }
}

// ============ 辅助函数 ============

function getKbName(kbId: string): string {
  const kb = store.availableKbs.find((k) => k.id === kbId)
  return kb?.name || kbId
}
</script>
