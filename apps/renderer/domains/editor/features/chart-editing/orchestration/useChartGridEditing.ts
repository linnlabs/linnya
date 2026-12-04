/**
 * @file useChartGridEditing.ts
 * @description 数据表格与源码草稿的协作：表格改动 → 候选规格 → 写回源码草稿（走同一个准入）；
 * 源码页签里直接改过、且仍然有效时，按新规格重建表格。
 *
 * 源码草稿（useChartEditDraft）仍是唯一的保存来源：表格只是它的另一种编辑方式。
 * 表格里读不成数字、或留空的格子先停在表格里，不写回源码，因此保存按钮自然不可用、预览保持最近一次有效的图。
 */

import { computed, ref, shallowRef, type Ref, type ShallowRef } from 'vue'
import { MARKDOWN_CHART_LIMITS, type MarkdownChartDiagnostic } from '@app/schemas'
import type { EditorMessageResolver } from '../../../definitions/editorMessages'
import {
  addGridRow,
  addGridSeries,
  chartGridFromSpec,
  chartGridLimits,
  locateChartDiagnostic,
  pasteGridBlock,
  readComboSeriesType,
  removeGridRow,
  removeGridSeries,
  resolveChartGrid,
  setComboSeriesType,
  setGridCell,
  type ChartGridAddress,
  type ChartGridDraft,
  type ChartGridIssue,
  type ComboSeriesType,
} from '../functions/chartDataGrid'
import type { ChartSourceEvaluation } from '../functions/chartSourceDraft'
import { chartGridRowHeaderTitle, listChartGridIssueItems } from '../functions/chartGridIssueText'

export interface UseChartGridEditingOptions {
  readonly sourceText: Readonly<Ref<string>>
  readonly evaluation: Readonly<ShallowRef<ChartSourceEvaluation>>
  readonly diagnostics: Readonly<Ref<readonly MarkdownChartDiagnostic[]>>
  readonly setSource: (text: string) => void
  readonly editorMessage: EditorMessageResolver
}

export function useChartGridEditing(options: UseChartGridEditingOptions) {
  const { editorMessage } = options
  const initial = options.evaluation.value
  const grid = shallowRef<ChartGridDraft | null>(initial.kind === 'valid' ? chartGridFromSpec(initial.spec) : null)
  const gridIssues = shallowRef<readonly ChartGridIssue[]>([])
  const rejectedPaste = shallowRef<{ rows: number; series: number } | null>(null)
  const pasteLimitMessage = computed(() => rejectedPaste.value
    ? editorMessage('editor.chart.grid.pasteLimit', {
      ...rejectedPaste.value, maxRows: MARKDOWN_CHART_LIMITS.maxCategories, maxSeries: MARKDOWN_CHART_LIMITS.maxSeries,
    }) : '')
  /** 表格当前对应的源码文字；源码被直接改过时两者不同，回到表格前要重建。 */
  const syncedText = ref(options.sourceText.value)

  function newSeriesName(index: number): string {
    return editorMessage('editor.chart.grid.newSeries', { index })
  }

  function commit(next: ChartGridDraft): void {
    rejectedPaste.value = null
    grid.value = next
    const resolution = resolveChartGrid(next)
    if (resolution.kind === 'issues') {
      gridIssues.value = resolution.issues
      return
    }
    gridIssues.value = []
    const text = JSON.stringify(resolution.candidate, null, 2)
    syncedText.value = text
    options.setSource(text)
  }

  function edit(change: (draft: ChartGridDraft) => ChartGridDraft): void {
    if (grid.value) commit(change(grid.value))
  }

  /** 切回表格时调用：源码在源码页签里改过且有效，就按它重建；无效则表格不可用，提示先修源码。 */
  function syncFromSource(): void {
    if (options.sourceText.value === syncedText.value) return
    rejectedPaste.value = null
    const evaluation = options.evaluation.value
    syncedText.value = options.sourceText.value
    gridIssues.value = []
    grid.value = evaluation.kind === 'valid' ? chartGridFromSpec(evaluation.spec) : null
  }

  const columns = computed(() => {
    const current = grid.value
    if (!current) return []
    return current.seriesNames.map((title, index) => ({ id: current.seriesIds[index] ?? `s${index}`, title }))
  })
  const rows = computed(() => {
    const current = grid.value
    if (!current) return []
    return current.categories.map((label, index) => ({
      id: current.rowIds[index] ?? `r${index}`,
      label,
      cells: current.values[index] ?? [],
    }))
  })
  const limits = computed(() => (grid.value ? chartGridLimits(grid.value) : null))
  const isCombo = computed(() => grid.value?.chartType === 'combo')

  const rowHeaderTitle = computed(() => chartGridRowHeaderTitle(grid.value?.chartType, editorMessage))

  /** 标红的格子：表格自己的问题，加上准入诊断里能落到格子上的部分。 */
  const invalidCells = computed<readonly ChartGridAddress[]>(() => [
    ...gridIssues.value.map(issue => issue.address),
    ...options.diagnostics.value.flatMap(diagnostic => {
      const address = locateChartDiagnostic(diagnostic)
      return address ? [address] : []
    }),
  ])
  const issueItems = computed(() => listChartGridIssueItems(grid.value, gridIssues.value, options.diagnostics.value, editorMessage))
  const issueCount = computed(() => issueItems.value.length)
  /**
   * 表格里有还没写回源码的问题（读不成数字、留空）。此时源码仍是上一次有效的内容，
   * 保存必须被挡住，否则会悄悄存下旧数据；源码在源码页签里被直接改过后，这些问题随表格一起作废。
   */
  const hasPendingGridIssues = computed(() => gridIssues.value.length > 0 && options.sourceText.value === syncedText.value)

  return {
    grid,
    columns,
    rows,
    limits,
    isCombo,
    rowHeaderTitle,
    invalidCells,
    issueItems,
    issueCount,
    hasPendingGridIssues,
    syncFromSource,
    updateCell: (address: ChartGridAddress, text: string) => edit(draft => setGridCell(draft, address, text)),
    addRow: () => edit(addGridRow),
    removeRow: (row: number) => edit(draft => removeGridRow(draft, row)),
    addSeries: () => edit(draft => addGridSeries(draft, newSeriesName(draft.seriesNames.length + 1))),
    removeSeries: (column: number) => edit(draft => removeGridSeries(draft, column)),
    pasteLimitMessage,
    paste(at: ChartGridAddress, block: readonly (readonly string[])[]) {
      if (!grid.value) return
      const result = pasteGridBlock(grid.value, at, block, newSeriesName)
      if (result.kind === 'tooLarge') rejectedPaste.value = { rows: result.rows, series: result.series }
      else commit(result.draft)
    },
    comboSeriesType: (column: number): ComboSeriesType => (grid.value ? readComboSeriesType(grid.value, column) : 'line'),
    setComboSeriesType: (column: number, type: ComboSeriesType) => edit(draft => setComboSeriesType(draft, column, type)),
  }
}
