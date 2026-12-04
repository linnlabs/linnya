// @vitest-environment jsdom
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
afterEach(() => { app?.unmount(); document.body.replaceChildren() })

async function openChart() {
  const initial = evaluateChartSource('{"chartType":"bar","categories":["A","B"],"series":[{"name":"S","values":[1,2]}]}')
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
