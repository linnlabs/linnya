/**
 * @file chartIssues.ts
 * @description 无效图表围栏的问题清单（粘贴、流式写入共用）：给人看的简短条目，指向第几个图表和字段路径。
 */

import type { MarkdownChartSpecInvalidError } from '@app/schemas'
import type { EditorMessageResolver } from '../../../definitions/editorMessages'
import { formatChartDiagnosticMessage } from './formatChartDiagnosticMessage'

const MAX_LISTED_ISSUES = 6

export function listChartIssues(
  error: MarkdownChartSpecInvalidError,
  editorMessage?: EditorMessageResolver,
): string[] {
  const prefix = error.context.chartOrdinal !== undefined ? `#${error.context.chartOrdinal} ` : ''
  const issues = error.diagnostics.slice(0, MAX_LISTED_ISSUES).map(diagnostic => {
    const location = diagnostic.location ? ` (${diagnostic.location.line}:${diagnostic.location.column})` : ''
    // 传入界面文案解析器时按当前语言展示诊断；无解析器时退回准入层稳定英文消息。
    const message = editorMessage ? formatChartDiagnosticMessage(diagnostic, editorMessage) : diagnostic.message
    return `${prefix}${diagnostic.path}${location}: ${message}`
  })
  const remaining = error.diagnostics.length - issues.length
  if (remaining > 0) issues.push(`+${remaining}`)
  return issues
}
