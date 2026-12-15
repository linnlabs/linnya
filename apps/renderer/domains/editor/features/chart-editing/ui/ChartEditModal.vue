<template>
  <Modal
    :is-visible="isVisible"
    :title="editorMessage('editor.chart.editor.title')"
    width="min(1120px, 94vw)"
    max-width="94vw"
    height="min(720px, 90dvh)"
    scroll-mode="internal"
    :close-on-esc="canDismiss"
    :close-on-overlay-click="canDismiss"
    @close="emit('cancel')"
    @after-leave="emit('after-leave')"
  >
    <div class="chart-edit-modal">
      <section
        class="chart-edit-modal__pane"
        :aria-label="editorMessage('editor.chart.grid.label')"
        @keydown="onPaneKeydown"
      >
        <header class="chart-edit-modal__pane-header">
          <SegmentedTabs
            v-model="activeTab"
            :tabs="tabs"
            :aria-label="editorMessage('editor.chart.editor.tabsLabel')"
          />
          <span
            class="chart-edit-modal__status"
            :class="statusClass"
            role="status"
          >{{ statusText }}</span>
        </header>

        <template v-if="activeTab === 'data'">
          <template v-if="grid">
            <p class="chart-edit-modal__hint">
              {{ editorMessage('editor.chart.grid.hint', { rowHeader: rowHeaderTitle }) }}
            </p>
            <p v-if="pasteLimitMessage" class="chart-edit-modal__notice" role="alert">{{ pasteLimitMessage }}</p>
            <DataGrid
              ref="dataGrid"
              class="chart-edit-modal__grid"
              :row-header-title="rowHeaderTitle"
              :columns="columns"
              :rows="rows"
              :invalid-cells="invalidCells"
              value-kind="decimal"
              :can-add-row="limits?.canAddRow"
              :can-remove-row="limits?.canRemoveRow"
              :can-add-column="limits?.canAddSeries"
              :can-remove-column="limits?.canRemoveSeries"
              :add-row-label="editorMessage('editor.chart.grid.addRow')"
              :add-column-label="editorMessage('editor.chart.grid.addSeries')"
              :remove-row-label="editorMessage('editor.chart.grid.removeRow')"
              :remove-column-label="editorMessage('editor.chart.grid.removeSeries')"
              :aria-label="editorMessage('editor.chart.grid.label')"
              @update-cell="updateCell"
              @add-row="onAddRow"
              @remove-row="removeRow"
              @add-column="onAddSeries"
              @remove-column="removeSeries"
              @paste="paste"
            >
              <template
                v-if="isCombo"
                #column-header-extra="{ index }"
              >
                <CustomSelect
                  class="chart-edit-modal__series-type"
                  :model-value="comboSeriesType(index)"
                  :options="comboTypeOptions"
                  variant="minimal"
                  :bordered="false"
                  font-size="var(--font-size-footnote)"
                  use-portal-to-body
                  show-selected-checkmark
                  :class-names="{ trigger: 'chart-edit-modal__series-type-trigger' }"
                  :trigger-aria-label="editorMessage('editor.chart.grid.seriesType')"
                  @update:model-value="value => onComboTypeChange(index, value)"
                />
              </template>
            </DataGrid>
            <ul
              v-if="issueItems.length > 0"
              class="chart-edit-modal__diagnostics"
            >
              <li
                v-for="item in issueItems"
                :key="item.key"
                class="chart-edit-modal__issue"
              >
                {{ item.text }}
              </li>
            </ul>
          </template>
          <p
            v-else
            class="chart-edit-modal__notice"
            role="alert"
          >
            {{ editorMessage('editor.chart.grid.sourceInvalid') }}
          </p>
        </template>

        <template v-else>
          <p class="chart-edit-modal__hint">
            {{ editorMessage('editor.chart.editor.hint') }}
          </p>
          <div
            ref="sourceHost"
            class="chart-edit-modal__source-host"
          >
            <CustomTextarea
              :model-value="sourceText"
              :rows="20"
              control-class="chart-edit-modal__source"
              spellcheck="false"
              autocapitalize="off"
              autocomplete="off"
              :aria-label="editorMessage('editor.chart.editor.source')"
              :aria-invalid="evaluation.kind === 'invalid'"
              @update:model-value="setSource"
            />
          </div>
          <ul
            v-if="diagnostics.length > 0"
            class="chart-edit-modal__diagnostics"
          >
            <li
              v-for="(item, index) in diagnostics"
              :key="index"
              class="chart-edit-modal__diagnostic"
            >
              <code class="chart-edit-modal__diagnostic-path">{{ describeLocation(item) }}</code>
              <span class="chart-edit-modal__diagnostic-message">{{ formatChartDiagnosticMessage(item, editorMessage) }}</span>
            </li>
          </ul>
        </template>
      </section>

      <section
        class="chart-edit-modal__pane chart-edit-modal__pane--preview"
        :aria-label="editorMessage('editor.chart.editor.preview')"
      >
        <header class="chart-edit-modal__pane-header">
          <h3 class="chart-edit-modal__pane-title">
            {{ editorMessage('editor.chart.editor.preview') }}
          </h3>
        </header>
        <ChartSurface
          :spec="previewSpec"
          :reading-key="null"
          :transitions="false"
        />
        <p
          v-if="previewIsStale || hasPendingGridIssues"
          class="chart-edit-modal__stale"
        >
          {{ editorMessage('editor.chart.editor.previewStale') }}
        </p>
      </section>
    </div>

    <template #footer>
      <div class="chart-edit-modal__footer">
        <p
          v-if="sourceChanged"
          class="chart-edit-modal__notice"
          role="alert"
        >
          {{ editorMessage('editor.chart.editor.sourceChanged') }}
        </p>
        <p
          v-else-if="isSample"
          class="chart-edit-modal__notice"
        >
          {{ editorMessage('editor.chart.editor.sampleNotice') }}
        </p>
        <ActionButtons
          :secondary-action-text="editorMessage('editor.chart.editor.cancel')"
          :primary-action-text="editorMessage('editor.chart.editor.save')"
          :is-primary-action-disabled="!canSave"
          @secondary-click="emit('cancel')"
          @primary-click="onConfirm"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, toRef, watch } from 'vue'
import {
  ActionButtons,
  CustomSelect,
  CustomTextarea,
  DataGrid,
  Modal,
  SegmentedTabs,
  type CustomSelectOption,
  type DataGridExposed,
} from '@linnya/renderer-ui'
import type { MarkdownChartDiagnostic, MarkdownChartSpec } from '@app/schemas'
import { useEditorLocalization } from '../../../ui/useEditorLocalization'
import { ChartSurface } from '../../chart-reading'
import type { ComboSeriesType } from '../functions/chartDataGrid'
import { formatChartDiagnosticMessage } from '../functions/formatChartDiagnosticMessage'
import { useChartEditDraft } from '../orchestration/useChartEditDraft'
import { useChartGridEditing } from '../orchestration/useChartGridEditing'

const props = withDefaults(defineProps<{
  /** 默认显示；宿主用 useModalPresence 挂载时传入，关闭时先变为 false 播放离场，after-leave 后再卸载。 */
  isVisible?: boolean
  spec: MarkdownChartSpec
  /** 刚插入的示例图表：保存按钮旁提示“数据是示例”。 */
  isSample?: boolean
  blocked?: boolean
}>(), { isVisible: true, isSample: false })

const emit = defineEmits<{
  confirm: [spec: MarkdownChartSpec]
  cancel: []
  'after-leave': []
}>()

const { editorMessage } = useEditorLocalization()
// 模态只拦截手工操作；Agent/Revision 仍可更新原块。保留草稿供复制，但禁止覆盖新版本。
const { sourceText, evaluation, previewSpec, diagnostics, canConfirm, sourceChanged, changed, previewIsStale, setSource, confirm }
  = useChartEditDraft({ initialSpec: props.spec, currentSpec: toRef(props, 'spec'), blocked: toRef(props, 'blocked') })
const {
  grid, columns, rows, limits, isCombo, rowHeaderTitle, invalidCells, issueItems, issueCount, hasPendingGridIssues,
  syncFromSource, updateCell, addRow, removeRow, addSeries, removeSeries, paste, pasteLimitMessage, comboSeriesType, setComboSeriesType,
} = useChartGridEditing({ sourceText, evaluation, diagnostics, setSource, editorMessage })

type ChartEditTab = 'data' | 'source'
const activeTab = ref<ChartEditTab>('data')
const tabs = computed(() => [
  { id: 'data', label: editorMessage('editor.chart.editor.tab.data') },
  { id: 'source', label: editorMessage('editor.chart.editor.tab.source') },
])
// CustomSelect 触发按钮读取选中项的 text 字段；若只写 label 会导致列头按钮只剩箭头无文字。
const comboTypeOptions = computed<CustomSelectOption<ComboSeriesType>[]>(() => [
  { value: 'bar', text: editorMessage('editor.chart.type.bar') },
  { value: 'line', text: editorMessage('editor.chart.type.line') },
  { value: 'area', text: editorMessage('editor.chart.type.area') },
])
const dataGrid = ref<DataGridExposed | null>(null)
const sourceHost = ref<HTMLElement | null>(null)

// 表格里还有没写回源码的问题时，源码仍是上一次有效内容，不能拿它保存。
const canSave = computed(() => canConfirm.value && !hasPendingGridIssues.value)
// 首次粘贴若有坏格，源码仍等于初稿，但表格已包含用户输入；只有主动取消可以丢弃它。
const canDismiss = computed(() => !changed.value && !hasPendingGridIssues.value)

const statusText = computed(() => {
  if (activeTab.value === 'data') {
    if (!grid.value) return ''
    return issueCount.value > 0
      ? editorMessage('editor.chart.grid.invalid', { count: issueCount.value })
      : editorMessage('editor.chart.grid.status', { series: columns.value.length, rows: rows.value.length })
  }
  if (evaluation.value.kind === 'valid') return editorMessage('editor.chart.editor.valid')
  if (evaluation.value.kind === 'invalid') return editorMessage('editor.chart.editor.invalid', { count: diagnostics.value.length })
  return ''
})
const statusClass = computed(() => {
  if (activeTab.value === 'data') return { 'is-invalid': issueCount.value > 0 }
  return { 'is-valid': evaluation.value.kind === 'valid', 'is-invalid': evaluation.value.kind === 'invalid' }
})

function describeLocation(item: MarkdownChartDiagnostic): string {
  return item.location ? `${item.location.line}:${item.location.column}` : item.path
}

function onConfirm(): void {
  if (!canSave.value) return
  const spec = confirm()
  if (spec) emit('confirm', spec)
}

/** Cmd/Ctrl + Enter 保存：表格与源码两个页签都适用。 */
function onPaneKeydown(event: KeyboardEvent): void {
  // 组字中的文字还没写进表单，这时保存会少掉最后一段。
  if (event.isComposing) return
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    onConfirm()
  }
}

async function onAddRow(): Promise<void> {
  addRow()
  await nextTick()
  dataGrid.value?.focusCell({ row: rows.value.length - 1, column: -1 })
}

/** 新系列先聚焦表头，让用户顺手起名。 */
async function onAddSeries(): Promise<void> {
  addSeries()
  await nextTick()
  dataGrid.value?.focusCell({ row: -1, column: columns.value.length - 1 })
}

function onComboTypeChange(index: number, value: ComboSeriesType | null): void {
  if (value) setComboSeriesType(index, value)
}

// 回到表格时，若源码在源码页签里改过，按新源码重建表格。
watch(activeTab, async tab => {
  await nextTick()
  if (tab === 'data') {
    syncFromSource()
    dataGrid.value?.focusCell({ row: 0, column: 0 })
  } else {
    sourceHost.value?.querySelector('textarea')?.focus()
  }
})

onMounted(async () => {
  await nextTick()
  if (grid.value) dataGrid.value?.focusCell({ row: 0, column: 0 })
  else activeTab.value = 'source'
})
</script>
