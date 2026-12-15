<template>
  <DraggablePanel
    :visible="isPanelVisible"
    width="auto"
    height="auto"
    :get-container="() => resolveEditorScrollRoot(editor)"
    initial-position="top-right"
    :position-offset="{ top: 16, right: 24 }"
    @close="handleClose"
  >
    <template #title>
      {{ editorMessage('editor.findReplace.title') }}
    </template>
    <div
      class="find-replace-panel"
      @keydown.stop
      @keydown.escape="handleEscapeKey"
    >
      <div class="find-replace-body">
        <!-- Search input -->
        <div class="find-replace-input-group">
          <input
            ref="searchInputRef"
            v-model="localSearchTerm"
            type="text"
            class="find-replace-input"
            :placeholder="editorMessage('editor.findReplace.searchPlaceholder')"
            @keydown.enter.exact="handleEnterKey($event, handleNext)"
            @keydown.enter.shift.exact="handleEnterKey($event, handlePrev)"
          >
          <div class="find-replace-input-actions">
            <span class="find-replace-count">{{ displayPosition }}</span>
            <IconButton
              :label="editorMessage('editor.findReplace.previous')"
              size="md"
              class="find-replace-nav-btn"
              :tooltip-text="`${editorMessage('editor.findReplace.previous')} (Shift+Enter)`"
              :disabled="!hasMatches"
              @mousedown.prevent
              @click="handlePrev"
            >
              <ChevronIcon
                direction="left"
                class="nav-icon"
              />
            </IconButton>
            <IconButton
              :label="editorMessage('editor.findReplace.next')"
              size="md"
              class="find-replace-nav-btn"
              :tooltip-text="`${editorMessage('editor.findReplace.next')} (Enter)`"
              :disabled="!hasMatches"
              @mousedown.prevent
              @click="handleNext"
            >
              <ChevronIcon
                direction="right"
                class="nav-icon"
              />
            </IconButton>
          </div>
        </div>

        <!-- Replace input -->
        <div class="find-replace-input-group">
          <input
            v-model="localReplaceTerm"
            type="text"
            class="find-replace-input"
            :placeholder="editorMessage('editor.findReplace.replacePlaceholder')"
          >
          <div class="find-replace-input-actions">
            <BaseButton
              variant="plain"
              :disabled="!canReplaceCurrent"
              :title="editorMessage('editor.findReplace.replaceCurrent')"
              @click="handleReplaceCurrent"
            >
              {{ editorMessage('editor.findReplace.replaceCurrent') }}
            </BaseButton>
            <BaseButton
              variant="plain"
              :disabled="!canReplaceAll"
              :title="editorMessage('editor.findReplace.replaceAll')"
              @click="handleReplaceAll"
            >
              {{ editorMessage('editor.findReplace.replaceAll') }}
            </BaseButton>
          </div>
        </div>

        <p
          v-if="hasReadonlyMatches"
          class="find-replace-no-matches"
        >
          {{ editorMessage('editor.findReplace.readonlyMatch') }}
        </p>

        <!-- Options -->
        <!-- CustomCheckbox 自身以原生 label 包裹复选框和文案并驱动 v-model，外层不再叠挂 @click 避免单次鼠标点击发生两次翻转抵消。 -->
        <div class="find-replace-options">
          <CustomCheckbox
            v-model="matchCaseModel"
            :class-names="findReplaceCheckboxClassNames"
          >
            {{ editorMessage('editor.findReplace.matchCase') }}
          </CustomCheckbox>
          <CustomCheckbox
            v-model="wholeWordModel"
            :class-names="findReplaceCheckboxClassNames"
          >
            {{ editorMessage('editor.findReplace.wholeWord') }}
          </CustomCheckbox>
          <CustomCheckbox
            v-model="useRegexModel"
            :class-names="findReplaceCheckboxClassNames"
          >
            {{ editorMessage('editor.findReplace.regex') }}
          </CustomCheckbox>
        </div>

        <!-- No matches message -->
        <div
          v-if="showNoMatches"
          class="find-replace-no-matches"
        >
          {{ editorMessage('editor.findReplace.noMatches') }}
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>

<script setup>
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot'
import { ref, watch, computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useFindReplaceStore } from '../store/useFindReplaceStore'
import { useUIStore } from '@/shared/stores/ui'
import { useDebounceFn } from '@vueuse/core'
import { BaseButton, CustomCheckbox, DraggablePanel, IconButton } from '@linnya/renderer-ui'
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useEditorLocalization } from '../../../ui/useEditorLocalization'

const store = useFindReplaceStore()
const uiStore = useUIStore()
const { editorMessage } = useEditorLocalization()

const findReplaceCheckboxClassNames = {
  item: 'find-replace-checkbox-item',
  label: 'find-replace-checkbox-label',
}

const editor = computed(() => uiStore.getEditor())

const {
  searchTerm,
  replaceTerm,
  matchCase,
  wholeWord,
  useRegex,
  isPanelVisible,
  focusRequestVersion,
  hasMatches,
  displayPosition
} = storeToRefs(store)

// Local state for inputs (to allow immediate UI updates)
const localSearchTerm = ref('')
const localReplaceTerm = ref('')

// 查找选项直接以 store 为单一事实源，避免输入查找词/替换词或文档变更重算时冲掉已勾选状态。
const matchCaseModel = computed({
  get: () => matchCase.value,
  set: (value) => store.setMatchCase(Boolean(value)),
})
const wholeWordModel = computed({
  get: () => wholeWord.value,
  set: (value) => store.setWholeWord(Boolean(value)),
})
const useRegexModel = computed({
  get: () => useRegex.value,
  set: (value) => store.setUseRegex(Boolean(value)),
})

const hasReadonlyMatches = computed(() => store.matches.some(match => match.replaceable === false))
const canReplaceCurrent = computed(() => store.currentMatch && store.currentMatch.replaceable !== false)
const canReplaceAll = computed(() => store.matches.some(match => match.replaceable !== false))
const searchInputRef = ref(null)
const showNoMatches = ref(false) // 是否显示"未找到匹配项"

// 按字段独立同步 store 的查找词与替换词，避免彼此修改时互相覆盖。
watch(searchTerm, (value) => {
  if (localSearchTerm.value !== value) {
    localSearchTerm.value = value
  }
}, { immediate: true })

watch(replaceTerm, (value) => {
  if (localReplaceTerm.value !== value) {
    localReplaceTerm.value = value
  }
}, { immediate: true })

// Debounced search update
const updateSearch = useDebounceFn((term, options) => {
  // 面板在去抖窗口内已被关闭时不再向编辑器补发迟到的搜索事务。
  if (!isPanelVisible.value) return
  store.setSearchTerm(term)

  // Trigger search in editor
  if (editor.value?.commands) {
    editor.value.commands.search(term, options)
  }
}, 150)

// Watch local inputs and trigger debounced search
watch([localSearchTerm, matchCase, wholeWord, useRegex], () => {
  const options = {
    matchCase: matchCase.value,
    wholeWord: wholeWord.value,
    useRegex: useRegex.value
  }

  updateSearch(localSearchTerm.value, options)
})

watch(localReplaceTerm, (value) => {
  store.setReplaceTerm(value)
})

// 监听匹配状态变化，控制"未找到匹配项"的显示
// 只在状态真正改变时更新，避免闪烁
watch([hasMatches, localSearchTerm], ([newHasMatches, newSearchTerm], [oldHasMatches]) => {
  if (!newSearchTerm) {
    // 搜索词为空时，隐藏消息
    showNoMatches.value = false
  } else if (newHasMatches !== oldHasMatches) {
    // 只在匹配状态真正改变时更新显示
    showNoMatches.value = !newHasMatches
  }
  // 如果搜索词改变但匹配状态没变，保持当前显示状态不变
})

function focusSearchInput() {
  searchInputRef.value?.focus()
  searchInputRef.value?.select()
}

// 面板首次按需懒加载挂载时 isPanelVisible 已为 true，immediate watcher 早于模板 ref 绑定执行，
// 必须在 onMounted（模板 ref 与子组件挂载完成后）记录打开前位置并立刻聚焦，避免首次按快捷键后焦点留在正文。
onMounted(() => {
  if (isPanelVisible.value) {
    editor.value?.commands?.captureSearchOrigin?.()
    focusSearchInput()
  }
})

// 后续显隐切换与面板已打开期间再次按快捷键，由 post watcher 在 v-show 更新可见后拉回焦点或关闭清理。
watch([isPanelVisible, focusRequestVersion], ([visible], [wasVisible]) => {
  if (visible) {
    if (!wasVisible) {
      editor.value?.commands?.captureSearchOrigin?.()
    }
    focusSearchInput()
  } else if (wasVisible) {
    // 面板关闭时先由 clearSearch 读取当前匹配与打开前位置，再统一清理高亮、重置 store 并把焦点归还正文。
    if (editor.value?.commands) {
      editor.value.commands.clearSearch({ restoreFocus: true })
    } else {
      store.reset()
    }
  }
}, { flush: 'post' })

function keepSearchInputFocused() {
  // 面板内导航不把焦点移回正文；若通过鼠标从别处点导航按钮，也将焦点收回到查找框以便连续按键导航。
  if (document.activeElement !== searchInputRef.value) {
    searchInputRef.value?.focus({ preventScroll: true })
  }
}

// Handlers
// 拼音选字时的回车是上屏、Esc 是取消候选，都归输入法；组字中的文字还没写进查询词。
function handleEnterKey(event, step) {
  if (event.isComposing) return
  event.preventDefault()
  step()
}

function handleEscapeKey(event) {
  if (event.isComposing) return
  event.preventDefault()
  handleClose()
}

function handleNext() {
  if (!hasMatches.value) return
  if (editor.value?.commands) {
    editor.value.commands.findNext({ focus: false })
  }
  keepSearchInputFocused()
}

function handlePrev() {
  if (!hasMatches.value) return
  if (editor.value?.commands) {
    editor.value.commands.findPrev({ focus: false })
  }
  keepSearchInputFocused()
}

function handleReplaceCurrent() {
  if (!hasMatches.value) return
  if (editor.value?.commands) {
    editor.value.commands.replaceCurrent(localReplaceTerm.value)
  }
}

function handleReplaceAll() {
  if (!hasMatches.value) return
  if (editor.value?.commands) {
    editor.value.commands.replaceAll(localReplaceTerm.value)
  }
}

function handleClose() {
  // 只需要隐藏面板，清理逻辑由 watch(isPanelVisible) 统一处理
  store.hidePanel()
}
</script>
