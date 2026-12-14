/**
 * @file chartGridIssueText.ts
 * @description 数据表格问题清单的文字：用类目名与系列名说清是哪一格，名字为空时退回“第几行 / 系列几”。
 *
 * 表格自己的问题（读不成数字、留空）优先列出，那时候选规格还没写回源码；
 * 没有这类问题时列出准入诊断，能落到格子上的用格子名称，其余（坐标轴、颜色等）保留字段路径。
 */

import type { MarkdownChartDiagnostic, MarkdownChartType } from '@app/schemas'
import type { EditorMessageResolver } from '../../../definitions/editorMessages'
import {
  locateChartDiagnostic,
  type ChartGridAddress,
  type ChartGridDraft,
  type ChartGridIssue,
} from './chartDataGrid'
import { formatChartDiagnosticMessage } from './formatChartDiagnosticMessage'

export interface ChartGridIssueItem {
  readonly key: string
  readonly text: string
}

export function describeChartGridLocation(
  draft: ChartGridDraft | null,
  address: ChartGridAddress,
  editorMessage: EditorMessageResolver,
): string {
  const seriesName = draft?.seriesNames[address.column]?.trim()
    || editorMessage('editor.chart.grid.seriesFallback', { index: address.column + 1 })
  const rowName = draft?.categories[address.row]?.trim()
    || editorMessage('editor.chart.grid.rowFallback', { index: address.row + 1 })
  if (address.row === -1) return seriesName
  if (address.column === -1) return rowName
  return `${rowName} · ${seriesName}`
}

export function listChartGridIssueItems(
  draft: ChartGridDraft | null,
  gridIssues: readonly ChartGridIssue[],
  diagnostics: readonly MarkdownChartDiagnostic[],
  editorMessage: EditorMessageResolver,
): readonly ChartGridIssueItem[] {
  const where = (address: ChartGridAddress): string => describeChartGridLocation(draft, address, editorMessage)
  if (gridIssues.length > 0) {
    return gridIssues.map(issue => ({
      key: `${issue.kind}:${issue.address.row}:${issue.address.column}`,
      text: issue.kind === 'number'
        ? editorMessage('editor.chart.grid.issue.number', { location: where(issue.address), text: issue.text })
        : editorMessage('editor.chart.grid.issue.blank', { location: where(issue.address) }),
    }))
  }
  return diagnostics.map((diagnostic, index) => {
    const address = locateChartDiagnostic(diagnostic)
    return {
      key: `${index}:${diagnostic.path}`,
      // 按当前语言格式化诊断文案和分隔符，避免数据页混入英文诊断或中文全角冒号。
      text: editorMessage('editor.chart.grid.issue.diagnostic', {
        location: address ? where(address) : diagnostic.path,
        message: formatChartDiagnosticMessage(diagnostic, editorMessage),
      }),
    }
  })
}

/** 第一列的标题：散点是 X 值，雷达是维度，其余是类目。 */
export function chartGridRowHeaderTitle(chartType: MarkdownChartType | undefined, editorMessage: EditorMessageResolver): string {
  if (chartType === 'scatter') return editorMessage('editor.chart.grid.xValue')
  if (chartType === 'radar') return editorMessage('editor.chart.table.dimension')
  return editorMessage('editor.chart.table.category')
}
