// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp, h, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { evaluateChartSource } from '../functions/chartSourceDraft'
import ChartEditModal from './ChartEditModal.vue'

// 测试目标是实际表格、草稿与模态关闭事件；图形绘制由 Desktop 场景覆盖。
vi.mock('../../chart-reading', () => ({ ChartSurface: { render: () => null } }))
vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({ editorMessage: (key: string) => key }),
}))

let app: App | undefined
afterEach(() => { app?.unmount(); document.head.replaceChildren(); document.body.replaceChildren() })

function loadModalGridCss(): void {
  const style = document.createElement('style')
  style.textContent = [
    readFileSync(resolve(__dirname, '../../../../../../../packages/renderer-ui/src/features/select-menu/styles/CustomSelect.css'), 'utf8'),
    readFileSync(resolve(__dirname, '../../../../../../../packages/renderer-ui/src/features/data-grid/styles/DataGrid.css'), 'utf8'),
    readFileSync(resolve(__dirname, '../../../styles/blocks/chart/ChartEditModal.css'), 'utf8'),
  ].join('\n')
  document.head.appendChild(style)
}

async function openChart(source = '{"chartType":"bar","categories":["A","B"],"series":[{"name":"S","values":[1,2]}]}') {
  const initial = evaluateChartSource(source)
  if (initial.kind !== 'valid') throw new Error('invalid chart fixture')
  const cancel = vi.fn(), confirm = vi.fn()
  app = createApp({ render: () => h(ChartEditModal, { spec: initial.spec, onCancel: cancel, onConfirm: confirm }) })
  app.use(createPinia())
  app.mount(document.body.appendChild(document.createElement('div')))
  await nextTick()
  return { cancel, confirm }
}

function cell(row: number, column: number): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`.chart-edit-modal input[data-row="${row}"][data-column="${column}"]`)
  if (!input) throw new Error('chart grid cell missing')
  return input
}

function action(name: 'save' | 'cancel'): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal-footer button'))
    .find(item => item.textContent?.trim() === `editor.chart.editor.${name}`)
  if (!button) throw new Error('chart action missing')
  return button
}

async function pasteMixedRows() {
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'new A\t75\nnew B\ttbc' } })
  cell(0, -1).dispatchEvent(paste)
  await nextTick()
}

it('首次粘贴有无效格时 Esc 和遮罩保留草稿，修正后保存整批数据', async () => {
  const { cancel, confirm } = await openChart()
  await pasteMixedRows()
  expect(action('save').disabled).toBe(true)
  cell(1, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  const overlay = document.querySelector<HTMLElement>('.modal-overlay')
  if (!overlay) throw new Error('modal missing')
  overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  overlay.click()
  expect(cancel).not.toHaveBeenCalled()
  expect(cell(1, 0).value).toBe('tbc')
  cell(1, 0).value = '80'
  cell(1, 0).dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  action('save').click()
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
    categories: ['new A', 'new B'], series: [expect.objectContaining({ values: [75, 80] })],
  }))
})

it('未改动时 Esc 可以退出，有待修格时仍能主动取消', async () => {
  const { cancel } = await openChart()
  cell(0, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  expect(cancel).toHaveBeenCalledTimes(1)
  await pasteMixedRows()
  action('cancel').click()
  expect(cancel).toHaveBeenCalledTimes(2)
})

it('输入法组字时的 Esc 不关弹窗，保存快捷键也不提交组字中的内容', async () => {
  const { cancel, confirm } = await openChart()
  cell(0, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }))
  cell(0, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, isComposing: true, bubbles: true, cancelable: true }))
  expect(cancel).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  cell(0, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('组合图数据表列头展示系列类型文案且类型选择器按内容收缩、不把系列名输入框挤出列宽', async () => {
  loadModalGridCss()
  const comboSource = JSON.stringify({
    chartType: 'combo',
    categories: ['类别 A', '类别 B'],
    series: [
      { name: '系列 A', chartType: 'bar', values: [32, 48] },
      { name: '系列 B', chartType: 'line', axis: 'secondary', values: [12, 18] },
    ],
    secondaryValueAxis: { title: '指标 Y' },
  })
  const { confirm } = await openChart(comboSource)

  const typeSelects = Array.from(document.querySelectorAll<HTMLElement>('.chart-edit-modal__series-type'))
  expect(typeSelects).toHaveLength(2)

  // 类型选择器触发按钮应显示当前系列类型文案，而不是只留箭头空白。
  const triggerLabels = typeSelects.map(select => select.querySelector('.selected-value')?.textContent?.trim())
  expect(triggerLabels).toEqual(['editor.chart.type.bar', 'editor.chart.type.line'])

  // 类型选择器不得保留 CustomSelect 默认的 width: 100%，否则在列头 flex 容器中会把系列名输入框推出单元格。
  for (const select of typeSelects) {
    expect(getComputedStyle(select).width).toBe('auto')
  }

  // 列头系列名输入框应按内容参与列宽（width: auto），不能用 width: 100% 抵消 field-sizing: content，且可直接修改并保存。
  const firstHeaderInput = cell(-1, 0)
  const secondHeaderInput = cell(-1, 1)
  expect(getComputedStyle(firstHeaderInput).width).toBe('auto')
  expect(firstHeaderInput.value).toBe('系列 A')
  expect(secondHeaderInput.value).toBe('系列 B')

  firstHeaderInput.value = '营收'
  firstHeaderInput.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  action('save').click()
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
    series: expect.arrayContaining([expect.objectContaining({ name: '营收', chartType: 'bar' })]),
  }))
})
