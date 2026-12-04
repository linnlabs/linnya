import { describe, expect, it } from 'vitest'
import { admitMarkdownChartFenceBody, type MarkdownChartSpec } from '@app/schemas'
import {
  addGridRow,
  addGridSeries,
  chartGridFromSpec,
  chartGridLimits,
  locateChartDiagnostic,
  parseGridNumber,
  pasteGridBlock,
  removeGridRow,
  removeGridSeries,
  resolveChartGrid,
  setComboSeriesType,
  setGridCell,
  type ChartGridDraft,
} from './chartDataGrid'

function admit(spec: unknown): MarkdownChartSpec {
  const admission = admitMarkdownChartFenceBody(JSON.stringify(spec))
  if (!admission.ok) throw new Error(admission.diagnostics.map(item => `${item.path}: ${item.message}`).join('\n'))
  return admission.spec
}

/** 表格交出的候选规格必须能通过与文档相同的准入。 */
function admitGrid(draft: ChartGridDraft) {
  const resolution = resolveChartGrid(draft)
  if (resolution.kind !== 'candidate') throw new Error(`grid has issues: ${JSON.stringify(resolution.issues)}`)
  return admitMarkdownChartFenceBody(JSON.stringify(resolution.candidate))
}

const bar = admit({
  chartType: 'bar',
  title: '营收',
  categories: [2023, 2024, '2025E'],
  series: [
    { name: '华东', values: [32, 48, 41], color: '#336699', pointColors: [null, '#ff0000', null] },
    { name: '华北', values: [24, 36, 30] },
  ],
  stacking: 'stacked',
})

describe('图表数据表格', () => {
  it('规格读进表格再原样交回，颜色、堆叠等表格不管的字段不丢，数字类目保持数字', () => {
    const draft = chartGridFromSpec(bar)
    expect(draft.categories).toEqual(['2023', '2024', '2025E'])
    expect(draft.values).toEqual([['32', '24'], ['48', '36'], ['41', '30']])
    const admission = admitGrid(draft)
    expect(admission.ok && admission.spec).toEqual(bar)
  })

  it('改一个数、改系列名后得到新的有效规格', () => {
    let draft = chartGridFromSpec(bar)
    draft = setGridCell(draft, { row: 1, column: 0 }, '1,234.5')
    draft = setGridCell(draft, { row: -1, column: 1 }, '华南')
    const admission = admitGrid(draft)
    if (!admission.ok) throw new Error('expected valid')
    expect(admission.spec.series[0]?.values[1]).toBe(1234.5)
    expect(admission.spec.series[1]?.name).toBe('华南')
  })

  it('读不成数字或留空的格子停在表格里，逐格报出，不交出候选规格', () => {
    let draft = chartGridFromSpec(bar)
    draft = setGridCell(draft, { row: 2, column: 1 }, '3o')
    draft = setGridCell(draft, { row: 0, column: -1 }, ' ')
    const resolution = resolveChartGrid(draft)
    expect(resolution.kind).toBe('issues')
    if (resolution.kind !== 'issues') return
    expect(resolution.issues).toEqual([
      { kind: 'blank', address: { row: 0, column: -1 } },
      { kind: 'number', address: { row: 2, column: 1 }, text: '3o' },
    ])
  })

  it('增删行时逐点颜色跟着对齐，补齐新行后仍是有效规格', () => {
    let draft = addGridRow(chartGridFromSpec(bar))
    draft = setGridCell(draft, { row: 3, column: -1 }, '2026E')
    draft = setGridCell(draft, { row: 3, column: 0 }, '50')
    draft = setGridCell(draft, { row: 3, column: 1 }, '40')
    draft = removeGridRow(draft, 0)
    const admission = admitGrid(draft)
    if (!admission.ok) throw new Error(JSON.stringify(admission.diagnostics))
    expect(admission.spec.categories).toEqual([2024, '2025E', '2026E'])
    const first = admission.spec.series[0]
    expect(first && 'pointColors' in first ? first.pointColors : undefined).toEqual(['#FF0000', null, null])
  })

  it('整块粘贴从所在格开始，超出时补行补系列', () => {
    const result = pasteGridBlock(chartGridFromSpec(bar), { row: -1, column: -1 }, [
      ['', '华东', '华北', '西南'],
      ['2023', '1', '2', '3'],
      ['2024', '4', '5', '6'],
      ['2025E', '7', '8', '9'],
      ['2026E', '10', '11', '12'],
    ], index => `系列 ${index}`)
    if (result.kind !== 'pasted') throw new Error('expected paste within chart limits')
    const draft = result.draft
    expect(draft.seriesNames).toEqual(['华东', '华北', '西南'])
    expect(draft.categories).toEqual(['2023', '2024', '2025E', '2026E'])
    const admission = admitGrid(draft)
    if (!admission.ok) throw new Error(JSON.stringify(admission.diagnostics))
    expect(admission.spec.series.map(series => series.values)).toEqual([[1, 4, 7, 10], [2, 5, 8, 11], [3, 6, 9, 12]])
  })

  it('组合图新增系列默认折线，可以改成柱状；至少保留两个系列', () => {
    const combo = admit({
      chartType: 'combo',
      categories: ['Q1', 'Q2'],
      series: [{ name: '收入', values: [1, 2], chartType: 'bar' }, { name: '增速', values: [3, 4], chartType: 'line' }],
    })
    expect(chartGridLimits(chartGridFromSpec(combo)).canRemoveSeries).toBe(false)
    let draft = addGridSeries(chartGridFromSpec(combo), '成本')
    draft = setGridCell(setGridCell(draft, { row: 0, column: 2 }, '5'), { row: 1, column: 2 }, '6')
    draft = setComboSeriesType(draft, 2, 'bar')
    const admission = admitGrid(draft)
    if (!admission.ok) throw new Error(JSON.stringify(admission.diagnostics))
    const added = admission.spec.series[2]
    expect(added && 'chartType' in added ? added.chartType : undefined).toBe('bar')
    expect(admitGrid(removeGridSeries(draft, 0)).ok).toBe(true)
  })

  it('散点图的第一列是数值 X，读不成数字时报在 X 格', () => {
    const scatter = admit({ chartType: 'scatter', categories: [1, 2, 3], series: [{ name: '样本', values: [3, 1, 2] }] })
    const resolution = resolveChartGrid(setGridCell(chartGridFromSpec(scatter), { row: 1, column: -1 }, '二'))
    expect(resolution.kind === 'issues' && resolution.issues).toEqual([{ kind: 'number', address: { row: 1, column: -1 }, text: '二' }])
  })

  it('数字读法：全角、千分位、科学计数可读；百分号与单位不猜', () => {
    expect(parseGridNumber('１２．５')).toBe(12.5)
    expect(parseGridNumber('－3')).toBe(-3)
    expect(parseGridNumber('12,345')).toBe(12345)
    expect(parseGridNumber('1e3')).toBe(1000)
    expect(parseGridNumber('12%')).toBeNull()
    expect(parseGridNumber('1,2')).toBeNull()
  })

  it('准入诊断落回对应的格子', () => {
    let draft = setGridCell(chartGridFromSpec(bar), { row: -1, column: 1 }, '华东')
    const admission = admitGrid(draft)
    expect(admission.ok).toBe(false)
    if (admission.ok) return
    expect(admission.diagnostics.map(locateChartDiagnostic)).toContainEqual({ row: -1, column: 1 })
    draft = setGridCell(draft, { row: -1, column: 1 }, '华北')
    expect(locateChartDiagnostic({ code: 'out_of_range', path: 'series[1].values[2]', message: '' })).toEqual({ row: 2, column: 1 })
    expect(locateChartDiagnostic({ code: 'out_of_range', path: 'valueAxis.max', message: '' })).toBeNull()
  })
})
