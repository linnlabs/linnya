/**
 * @file chartSlashItems.ts
 * @description Slash 菜单里的“图表”分组：八种图表各一项、各用自己的图标，选择后得到明确标注为示例数据的合法图表并打开源码面板。
 *
 * 条目只描述标题、检索别名和命令；插入逻辑由 ChartBlock 的 `convertToSampleChart` 命令承担，
 * Slash 扩展不需要了解图表规格。
 */

import type { Editor, Range } from '@tiptap/core'
import type { Component } from 'vue'
import {
  ChartAreaIcon,
  ChartBarIcon,
  ChartComboIcon,
  ChartDoughnutIcon,
  ChartLineIcon,
  ChartPieIcon,
  ChartRadarIcon,
  ChartScatterIcon,
} from '@linnya/renderer-ui/icons'
import { MARKDOWN_CHART_TYPES, type MarkdownChartType } from '@app/schemas'
import type { EditorMessageResolver } from '../../../definitions/editorMessages'

export interface ChartSlashItem {
  readonly id: string
  readonly title: string
  readonly iconComponent: Component
  readonly aliases: readonly string[]
  readonly group: string
  readonly command: (context: { editor: Editor; range: Range }) => void
}

// 用 Record 穷举图表类型：schemas 新增类型时这里编译失败，提醒补图标，不会悄悄落回某个通用图标。
const CHART_TYPE_ICONS: Readonly<Record<MarkdownChartType, Component>> = {
  bar: ChartBarIcon,
  line: ChartLineIcon,
  area: ChartAreaIcon,
  pie: ChartPieIcon,
  doughnut: ChartDoughnutIcon,
  scatter: ChartScatterIcon,
  radar: ChartRadarIcon,
  combo: ChartComboIcon,
}

function aliasesOf(chartType: MarkdownChartType, localizedTitle: string): readonly string[] {
  return ['chart', 'graph', '图表', chartType, localizedTitle]
}

export function createChartSlashItems(editorMessage: EditorMessageResolver, group: string): readonly ChartSlashItem[] {
  return MARKDOWN_CHART_TYPES.map((chartType): ChartSlashItem => {
    const title = editorMessage(`editor.chart.type.${chartType}`)
    return {
      id: `chart-${chartType}`,
      title,
      iconComponent: CHART_TYPE_ICONS[chartType],
      aliases: aliasesOf(chartType, title),
      group,
      command: ({ editor, range }) => {
        // convertToSampleChart 会立即打开图表编辑弹窗；不调用 focus() 避免 rAF 延迟把焦点抢回正文
        editor.chain().deleteRange(range).convertToSampleChart(chartType).run()
      },
    }
  })
}
