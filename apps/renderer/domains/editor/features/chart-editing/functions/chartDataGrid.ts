/**
 * @file chartDataGrid.ts
 * @description 图表数据表格的纯规则：规格 ⇄ 表格文字、增删行与系列、整块粘贴、把准入诊断落到格子上。
 *
 * 表格只改“数据”：类目、系列名与数值。颜色、坐标轴、堆叠等其余字段原样留在 base（规格的 JSON 对象）里；
 * 增删行时同步调整按行对齐的数组（类目、系列的 pointColors、散点的 pointLabels），结构始终对齐。
 * 表格交出的只是候选规格，是否有效仍由与文档相同的准入判断，这里不重复那些规则。
 */

import { isRecord } from '@linnya/foundation'
import {
  MARKDOWN_CHART_LIMITS,
  type MarkdownChartDiagnostic,
  type MarkdownChartSpec,
  type MarkdownChartType,
} from '@app/schemas'

type JsonRecord = { readonly [key: string]: unknown }

/** 格子坐标：row = -1 是表头（系列名），column = -1 是第一列（类目）。 */
export interface ChartGridAddress {
  readonly row: number
  readonly column: number
}

export interface ChartGridDraft {
  readonly chartType: MarkdownChartType
  /** 规格除数据外的全部字段；`categories` 与每个系列里的按行数组随增删行同步。 */
  readonly base: JsonRecord
  readonly rowIds: readonly string[]
  readonly seriesIds: readonly string[]
  readonly categories: readonly string[]
  readonly seriesNames: readonly string[]
  /** values[row][series]：输入框里的原始文字。 */
  readonly values: readonly (readonly string[])[]
  /** 生成新行、新系列身份用的计数。 */
  readonly nextKey: number
}

export type ChartGridIssue =
  | { readonly kind: 'number'; readonly address: ChartGridAddress; readonly text: string }
  | { readonly kind: 'blank'; readonly address: ChartGridAddress }

export type ChartGridResolution =
  | { readonly kind: 'candidate'; readonly candidate: JsonRecord }
  | { readonly kind: 'issues'; readonly issues: readonly ChartGridIssue[] }

export type ComboSeriesType = 'bar' | 'line' | 'area'

export interface ChartGridLimits {
  readonly canAddRow: boolean
  readonly canRemoveRow: boolean
  readonly canAddSeries: boolean
  readonly canRemoveSeries: boolean
}

function readArray(record: JsonRecord, key: string): readonly unknown[] {
  const value = record[key]
  return Array.isArray(value) ? value : []
}

function readSeries(base: JsonRecord): readonly JsonRecord[] {
  return readArray(base, 'series').filter(isRecord)
}

/** 数字的表格文字：不做千分位与本地化，保证读回时得到同一个数。 */
export function formatGridNumber(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

/**
 * 把格子里的文字读成数字。接受全角数字与符号、千分位逗号（1,234.5），以及前后空白；
 * 百分号、单位等不猜测含义，交给用户改成纯数字。
 */
export function parseGridNumber(text: string): number | null {
  const normalized = text
    .trim()
    .replace(/[０-９]/g, digit => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/[－−]/g, '-')
    .replace(/[．]/g, '.')
    .replace(/[，]/g, ',')
  if (normalized === '') return null
  const plain = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(normalized) ? normalized.replace(/,/g, '') : normalized
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(plain)) return null
  const value = Number(plain)
  return Number.isFinite(value) ? value : null
}

export function chartGridFromSpec(spec: MarkdownChartSpec): ChartGridDraft {
  const categories = spec.categories.map(category => (typeof category === 'number' ? formatGridNumber(category) : category))
  return {
    chartType: spec.chartType,
    base: spec,
    rowIds: categories.map((_, index) => `r${index}`),
    seriesIds: spec.series.map((_, index) => `s${index}`),
    categories,
    seriesNames: spec.series.map(series => series.name),
    values: categories.map((_, row) => spec.series.map(series => formatGridNumber(series.values[row]))),
    nextKey: Math.max(categories.length, spec.series.length),
  }
}

export function chartGridLimits(draft: ChartGridDraft): ChartGridLimits {
  const minSeries = draft.chartType === 'combo' ? 2 : 1
  const minRows = draft.chartType === 'radar' ? 3 : 1
  return {
    canAddRow: draft.categories.length < MARKDOWN_CHART_LIMITS.maxCategories,
    canRemoveRow: draft.categories.length > minRows,
    canAddSeries: draft.seriesNames.length < MARKDOWN_CHART_LIMITS.maxSeries,
    canRemoveSeries: draft.seriesNames.length > minSeries,
  }
}

export function setGridCell(draft: ChartGridDraft, address: ChartGridAddress, text: string): ChartGridDraft {
  if (address.row === -1 && address.column >= 0) {
    return { ...draft, seriesNames: draft.seriesNames.map((name, index) => (index === address.column ? text : name)) }
  }
  if (address.column === -1 && address.row >= 0) {
    return { ...draft, categories: draft.categories.map((category, index) => (index === address.row ? text : category)) }
  }
  return {
    ...draft,
    values: draft.values.map((row, rowIndex) => (rowIndex === address.row
      ? row.map((cell, columnIndex) => (columnIndex === address.column ? text : cell))
      : row)),
  }
}

/** 在每个系列与规格里按行对齐的数组上执行同一个改动（插入或删除第 row 行）。 */
function editRowAlignedArrays(base: JsonRecord, edit: (values: readonly unknown[], key: string) => unknown[]): JsonRecord {
  const series = readSeries(base).map(item => ('pointColors' in item
    ? { ...item, pointColors: edit(readArray(item, 'pointColors'), 'pointColors') }
    : item))
  const next: { [key: string]: unknown } = { ...base, series, categories: edit(readArray(base, 'categories'), 'categories') }
  if ('pointLabels' in base) next['pointLabels'] = edit(readArray(base, 'pointLabels'), 'pointLabels')
  return next
}

export function addGridRow(draft: ChartGridDraft): ChartGridDraft {
  const row = draft.categories.length
  return {
    ...draft,
    // 新行的逐点颜色留空（跟随系列色）；散点对象名先用序号，避免出现空名。
    base: editRowAlignedArrays(draft.base, (values, key) => [
      ...values,
      key === 'pointColors' ? null : key === 'pointLabels' ? String(row + 1) : '',
    ]),
    rowIds: [...draft.rowIds, `r${draft.nextKey}`],
    categories: [...draft.categories, ''],
    values: [...draft.values, draft.seriesNames.map(() => '')],
    nextKey: draft.nextKey + 1,
  }
}

export function removeGridRow(draft: ChartGridDraft, row: number): ChartGridDraft {
  const keep = (_: unknown, index: number): boolean => index !== row
  return {
    ...draft,
    base: editRowAlignedArrays(draft.base, values => values.filter(keep)),
    rowIds: draft.rowIds.filter(keep),
    categories: draft.categories.filter(keep),
    values: draft.values.filter(keep),
  }
}

export function addGridSeries(draft: ChartGridDraft, name: string): ChartGridDraft {
  // 组合图的每个系列必须声明类型；新系列默认折线，与柱子区分开。
  const template: JsonRecord = draft.chartType === 'combo' ? { chartType: 'line' } : {}
  return {
    ...draft,
    base: { ...draft.base, series: [...readSeries(draft.base), template] },
    seriesIds: [...draft.seriesIds, `s${draft.nextKey}`],
    seriesNames: [...draft.seriesNames, name],
    values: draft.values.map(row => [...row, '']),
    nextKey: draft.nextKey + 1,
  }
}

export function removeGridSeries(draft: ChartGridDraft, column: number): ChartGridDraft {
  const keep = (_: unknown, index: number): boolean => index !== column
  return {
    ...draft,
    base: { ...draft.base, series: readSeries(draft.base).filter(keep) },
    seriesIds: draft.seriesIds.filter(keep),
    seriesNames: draft.seriesNames.filter(keep),
    values: draft.values.map(row => row.filter(keep)),
  }
}

export function readComboSeriesType(draft: ChartGridDraft, column: number): ComboSeriesType {
  const value = readSeries(draft.base)[column]?.['chartType']
  return value === 'bar' || value === 'area' ? value : 'line'
}

export function setComboSeriesType(draft: ChartGridDraft, column: number, type: ComboSeriesType): ChartGridDraft {
  return {
    ...draft,
    base: {
      ...draft.base,
      series: readSeries(draft.base).map((series, index) => (index === column ? { ...series, chartType: type } : series)),
    },
  }
}

/**
 * 从某个格子起整块粘贴；先核对完整范围，再补行、补系列，避免提交看似有效的半份数据。
 * 起点在表头行时第一行写入系列名，起点在第一列时第一格写入类目，与表格软件的“从这里贴”一致。
 */
export function pasteGridBlock(
  draft: ChartGridDraft,
  at: ChartGridAddress,
  block: readonly (readonly string[])[],
  newSeriesName: (index: number) => string,
): { kind: 'pasted'; draft: ChartGridDraft } | { kind: 'tooLarge'; rows: number; series: number } {
  const widest = block.reduce((width, line) => Math.max(width, line.length), 0)
  const neededSeries = Math.max(draft.seriesNames.length, at.column + widest)
  const neededRows = Math.max(draft.categories.length, at.row + block.length)
  if (neededRows > MARKDOWN_CHART_LIMITS.maxCategories || neededSeries > MARKDOWN_CHART_LIMITS.maxSeries) {
    return { kind: 'tooLarge', rows: neededRows, series: neededSeries }
  }
  let next = draft
  while (next.seriesNames.length < neededSeries) next = addGridSeries(next, newSeriesName(next.seriesNames.length + 1))
  while (next.categories.length < neededRows) next = addGridRow(next)
  block.forEach((line, lineIndex) => {
    line.forEach((text, cellIndex) => {
      const address = { row: at.row + lineIndex, column: at.column + cellIndex }
      const inRows = address.row >= -1 && address.row < next.categories.length
      const inColumns = address.column >= -1 && address.column < next.seriesNames.length
      const isCorner = address.row === -1 && address.column === -1
      if (inRows && inColumns && !isCorner) next = setGridCell(next, address, text.trim())
    })
  })
  return { kind: 'pasted', draft: next }
}

/**
 * 读出候选规格。表格层只检查它独有的问题：数值格要能读成数字，类目与系列名不能留空；
 * 其余（重名、范围、上限等）留给准入，由 {@link locateChartDiagnostic} 落回格子。
 */
export function resolveChartGrid(draft: ChartGridDraft): ChartGridResolution {
  const issues: ChartGridIssue[] = []
  const isScatter = draft.chartType === 'scatter'
  const baseCategories = readArray(draft.base, 'categories')

  draft.seriesNames.forEach((name, column) => {
    if (name.trim() === '') issues.push({ kind: 'blank', address: { row: -1, column } })
  })
  const categories = draft.categories.map((text, row): unknown => {
    const address = { row, column: -1 }
    if (text.trim() === '') {
      issues.push({ kind: 'blank', address })
      return text
    }
    if (isScatter) {
      const value = parseGridNumber(text)
      if (value === null) issues.push({ kind: 'number', address, text })
      return value
    }
    // 原本是数字的类目（如年份）只要文字没变就保持数字，避免一次编辑把整列类目改成字符串。
    const original = baseCategories[row]
    return typeof original === 'number' && formatGridNumber(original) === text ? original : text
  })
  const columns = draft.seriesNames.map((_, column) => draft.values.map((row, rowIndex) => {
    const text = row[column] ?? ''
    const address = { row: rowIndex, column }
    if (text.trim() === '') {
      issues.push({ kind: 'blank', address })
      return 0
    }
    const value = parseGridNumber(text)
    if (value === null) issues.push({ kind: 'number', address, text })
    return value ?? 0
  }))
  if (issues.length > 0) return { kind: 'issues', issues }

  const series = readSeries(draft.base).map((item, column) => ({
    ...item,
    name: draft.seriesNames[column] ?? '',
    values: columns[column] ?? [],
  }))
  return { kind: 'candidate', candidate: { ...draft.base, categories, series } }
}

/** 准入诊断对应的格子；不对应任何格子的（坐标轴、颜色等）返回 null，按原文列出。 */
export function locateChartDiagnostic(diagnostic: MarkdownChartDiagnostic): ChartGridAddress | null {
  const category = /^categories\[(\d+)\]$/.exec(diagnostic.path)
  if (category) return { row: Number(category[1]), column: -1 }
  const name = /^series\[(\d+)\]\.name$/.exec(diagnostic.path)
  if (name) return { row: -1, column: Number(name[1]) }
  const value = /^series\[(\d+)\]\.values\[(\d+)\]$/.exec(diagnostic.path)
  if (value) return { row: Number(value[2]), column: Number(value[1]) }
  return null
}
