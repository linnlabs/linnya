// @vitest-environment jsdom

import { createPinia } from 'pinia'
import { createApp, h, nextTick, type App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  admitMarkdownChartFenceBody,
  admitMarkdownChartSpec,
  MarkdownChartSpecInvalidError,
} from '@app/schemas'
import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization'
import type { EditorMessageResolver } from '../../../definitions/editorMessages'
import { EDITOR_MESSAGE_CATALOG } from '../../../definitions/editorMessageCatalog'
import { listChartGridIssueItems } from './chartGridIssueText'
import { listChartIssues } from './chartIssues'
import { evaluateChartSource } from './chartSourceDraft'
import ChartEditModal from '../ui/ChartEditModal.vue'

vi.mock('../../chart-reading', () => ({ ChartSurface: { render: () => null } }))

const zhMessage: EditorMessageResolver = (key, params) => {
  const template = EDITOR_MESSAGE_CATALOG.catalogs['zh-CN']?.[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))
}
const enMessage: EditorMessageResolver = (key, params) => {
  const template = EDITOR_MESSAGE_CATALOG.catalogs['en-US']?.[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))
}

let currentLocale: 'zh-CN' | 'en-US' = 'zh-CN'
vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({
    editorMessage: (key: string, params?: Record<string, string | number>) =>
      (currentLocale === 'zh-CN' ? zhMessage(key as never, params) : enMessage(key as never, params)),
  }),
}))

let app: App | undefined

beforeEach(() => {
  registerMessageCatalogs(EDITOR_MESSAGE_CATALOG)
  currentLocale = 'zh-CN'
})

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
  unregisterMessageCatalogOwner(EDITOR_MESSAGE_CATALOG.owner)
})

async function openModalInSourceTab(locale: 'zh-CN' | 'en-US') {
  currentLocale = locale
  const initial = evaluateChartSource('{"chartType":"bar","categories":["A","B"],"series":[{"name":"S","values":[1,2]}]}')
  if (initial.kind !== 'valid') throw new Error('invalid fixture')
  app = createApp({ render: () => h(ChartEditModal, { spec: initial.spec }) })
  app.use(createPinia())
  app.mount(document.body.appendChild(document.createElement('div')))
  await nextTick()

  const sourceTab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'))[1]
  sourceTab?.click()
  await nextTick()
  const textarea = document.querySelector<HTMLTextAreaElement>('.chart-edit-modal__source')
  if (!textarea) throw new Error('source textarea missing')
  return textarea
}

async function setSourceText(textarea: HTMLTextAreaElement, text: string) {
  textarea.value = text
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return Array.from(document.querySelectorAll('.chart-edit-modal__diagnostic')).map(item => ({
    location: item.querySelector('.chart-edit-modal__diagnostic-path')?.textContent?.trim() ?? '',
    message: item.querySelector('.chart-edit-modal__diagnostic-message')?.textContent?.trim() ?? '',
  }))
}

describe('图表校验诊断本地化', () => {
  it('中文界面源码页在 JSON 语法错误时展示中文提示并保留行列位置，英文界面保持英文', async () => {
    const zhTextarea = await openModalInSourceTab('zh-CN')

    const plainInvalid = await setSourceText(zhTextarea, '探针样例')
    expect(plainInvalid).toHaveLength(1)
    expect(plainInvalid[0]?.location).toBe('$')
    expect(plainInvalid[0]?.message).not.toMatch(/the fence body is not valid JSON|Unexpected token/i)
    expect(plainInvalid[0]?.message).toMatch(/JSON/)
    expect(plainInvalid[0]?.message).toMatch(/双引号/)

    const locatedInvalid = await setSourceText(zhTextarea, '{\n  "chartType": "bar",\n  categories: []\n}')
    expect(locatedInvalid).toHaveLength(1)
    expect(locatedInvalid[0]?.location).toMatch(/^3:\d+$/)
    expect(locatedInvalid[0]?.message).not.toMatch(/the fence body is not valid JSON/i)
    expect(locatedInvalid[0]?.message).toMatch(/第 3 行/)

    app?.unmount()
    document.body.replaceChildren()

    const enTextarea = await openModalInSourceTab('en-US')
    const enInvalid = await setSourceText(enTextarea, '{\n  "chartType": "bar",\n  categories: []\n}')
    expect(enInvalid).toHaveLength(1)
    expect(enInvalid[0]?.location).toMatch(/^3:\d+$/)
    expect(enInvalid[0]?.message).toMatch(/strict JSON/i)
    expect(enInvalid[0]?.message).not.toMatch(/[\u4e00-\u9fa5]/)
  })

  it('中文界面下图表规则与字段校验诊断（源码页、数据表、粘贴弹窗）均使用中文文案', () => {
    const invalidCases = [
      admitMarkdownChartFenceBody('   '),
      admitMarkdownChartFenceBody('[1, 2]'),
      admitMarkdownChartSpec({ chartType: 'funnel', categories: ['A'], series: [{ name: 'S', values: [1] }] }),
      admitMarkdownChartSpec({ chartType: 'bar', version: 2, categories: ['A'], series: [{ name: 'S', values: [1] }] }),
      admitMarkdownChartSpec({ chartType: 'bar', extraField: 1, categories: ['A'], series: [{ name: 'S', values: [1] }] }),
      admitMarkdownChartSpec({ chartType: 'bar', radarScale: { min: 0, max: 10 }, categories: ['A'], series: [{ name: 'S', values: [1] }] }),
      admitMarkdownChartSpec({
        chartType: 'bar',
        categories: ['A', 'B'],
        series: [
          { name: 'DupSeries', values: [1, 2] },
          { name: 'DupSeries', values: [1] },
        ],
        valueAxis: { min: 5 },
      }),
      admitMarkdownChartSpec({
        chartType: 'combo',
        categories: ['A'],
        series: [
          { name: 'S1', chartType: 'bar', values: [1], lineDash: 'dash' },
          { name: 'S2', chartType: 'line', axis: 'secondary', values: [2] },
        ],
      }),
    ]

    for (const result of invalidCases) {
      expect(result.ok).toBe(false)
      if (result.ok) continue

      const error = new MarkdownChartSpecInvalidError(result.diagnostics, { chartOrdinal: 1 })
      const pasteIssuesZh = listChartIssues(error, zhMessage)
      const gridIssuesZh = listChartGridIssueItems(null, [], result.diagnostics, zhMessage)
      const pasteIssuesEn = listChartIssues(error, enMessage)
      const gridIssuesEn = listChartGridIssueItems(null, [], result.diagnostics, enMessage)

      for (const line of pasteIssuesZh) {
        expect(line).toMatch(/[\u4e00-\u9fa5]/)
        expect(line).not.toMatch(/the fence body|must be one of|does not apply|unknown field|repeats series|one value per category|include zero|require secondaryValueAxis/i)
      }
      for (const item of gridIssuesZh) {
        expect(item.text).toMatch(/[\u4e00-\u9fa5]/)
      }
      for (const line of pasteIssuesEn) {
        expect(line).not.toMatch(/[\u4e00-\u9fa5]/)
      }
      for (const item of gridIssuesEn) {
        expect(item.text).not.toMatch(/[\u4e00-\u9fa5]/)
        expect(item.text).not.toContain('：')
      }
    }
  })
})
