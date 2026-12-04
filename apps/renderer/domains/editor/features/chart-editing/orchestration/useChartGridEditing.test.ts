// @vitest-environment jsdom
import { createApp, defineComponent, h } from 'vue'
import { expect, it } from 'vitest'
import { evaluateChartSource } from '../functions/chartSourceDraft'
import { useChartEditDraft } from './useChartEditDraft'
import { useChartGridEditing } from './useChartGridEditing'

const editorMessage = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key

function mountEditing(source: string) {
  const evaluation = evaluateChartSource(source)
  if (evaluation.kind !== 'valid') throw new Error('fixture invalid')
  let result: { draft: ReturnType<typeof useChartEditDraft>; grid: ReturnType<typeof useChartGridEditing> } | undefined
  const app = createApp(defineComponent({ setup() {
    const draft = useChartEditDraft({ initialSpec: evaluation.spec, previewDebounceMs: 0 })
    const grid = useChartGridEditing({ ...draft, editorMessage })
    result = { draft, grid }
    return () => h('div')
  } }))
  app.mount(document.createElement('div'))
  if (!result) throw new Error('not mounted')
  return { ...result, unmount: () => app.unmount() }
}

const SOURCE = '{"chartType":"bar","categories":["A","B"],"series":[{"name":"S","values":[1,2]}]}'

it('超限粘贴整批拒绝，保留草稿并提示所需行列；边界内可保存', () => {
  const { draft, grid, unmount } = mountEditing(SOURCE)
  try {
    grid.updateCell({ row: 1, column: 0 }, '47')
    const before = draft.sourceText.value
    const rows = Array.from({ length: 1001 }, (_, i) => [`项目${i + 1}`, String(i + 1)])
    grid.paste({ row: 0, column: -1 }, rows)
    expect(draft.sourceText.value).toBe(before)
    expect(grid.pasteLimitMessage.value).toContain('"rows":1001')
    grid.paste({ row: 1, column: -1 }, rows.slice(0, 1000))
    expect(grid.pasteLimitMessage.value).toContain('"rows":1001')
    grid.paste({ row: 0, column: 1 }, [Array<string>(20).fill('8')])
    expect(grid.pasteLimitMessage.value).toContain('"series":21')
    expect(draft.confirm()?.series[0]?.values).toEqual([1, 47])
    grid.paste({ row: 0, column: -1 }, rows.slice(0, 1000))
    expect(grid.pasteLimitMessage.value).toBe('')
    expect(draft.confirm()?.categories.at(-1)).toBe('项目1000')
    grid.paste({ row: -1, column: 0 }, [Array.from({ length: 20 }, (_, i) => `系列${i + 1}`)])
    expect(grid.columns.value).toHaveLength(20)
    expect(grid.pasteLimitMessage.value).toBe('')
  } finally { unmount() }
})

it('表格改动写回源码草稿，保存拿到的是表格里的数据', () => {
  const { draft, grid, unmount } = mountEditing(SOURCE)
  try {
    grid.updateCell({ row: 1, column: 0 }, '20')
    expect(draft.evaluation.value.kind).toBe('valid')
    expect(draft.confirm()?.series[0]?.values).toEqual([1, 20])
  } finally { unmount() }
})

it('表格里有读不成数字的格子时不写回源码，并挡住保存；改好后恢复', () => {
  const { draft, grid, unmount } = mountEditing(SOURCE)
  try {
    const before = draft.sourceText.value
    grid.updateCell({ row: 0, column: 0 }, 'abc')
    expect(draft.sourceText.value).toBe(before)
    expect(grid.hasPendingGridIssues.value).toBe(true)
    expect(grid.invalidCells.value).toEqual([{ row: 0, column: 0 }])
    expect(grid.issueItems.value).toHaveLength(1)
    grid.updateCell({ row: 0, column: 0 }, '7')
    expect(grid.hasPendingGridIssues.value).toBe(false)
    expect(draft.confirm()?.series[0]?.values).toEqual([7, 2])
  } finally { unmount() }
})

it('源码页签里改过后回到表格，按新源码重建；源码无效时表格不可用', () => {
  const { draft, grid, unmount } = mountEditing(SOURCE)
  try {
    grid.updateCell({ row: 0, column: 0 }, 'abc')
    draft.setSource(SOURCE.replace('"S"', '"新系列"'))
    expect(grid.hasPendingGridIssues.value).toBe(false)
    grid.syncFromSource()
    expect(grid.columns.value.map(column => column.title)).toEqual(['新系列'])
    expect(grid.invalidCells.value).toEqual([])
    draft.setSource('{"chartType":')
    grid.syncFromSource()
    expect(grid.grid.value).toBeNull()
  } finally { unmount() }
})
