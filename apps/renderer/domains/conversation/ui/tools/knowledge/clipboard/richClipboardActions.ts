/**
 * @file richClipboardActions.ts
 * @description 对话侧“复制 / 导出”为公共工具函数（供 visual-row 操作行 / UiCardGroup 复用）
 *
 * 约束（中文，重要）：
 * - 复制与另存都只以回答的源 Markdown 为依据，不读对话界面：界面里有代码语言角标、
 *   隐藏的“已复制”、公式的多份渲染文本和改写过的文件链接文字，都不属于回答内容；
 * - 复制优先写入 `text/html + text/plain`，让表格/列表保持结构；
 * - 失败语义显式化：返回结构化结果，由调用方决定 UI 提示。
 */

import type { ConversationCitation } from '@app/schemas'
import {
  collectAnswerMarkdownCitationHydration,
  type AnswerMarkdownCitationSource,
  type ConversationCitationHydrationStats,
} from '../../../../features/citation-presentation'
import { getMarkdownClipboardHtmlPort } from '../../../../../../shared/ports/markdownClipboardHtmlPort'
import {
  saveTurnAnswerAsDocument,
  type SaveTurnAnswerAsDocumentResult,
} from '../export/saveTurnAnswerAsDocument'
import type { ConversationMessageResolver } from '../../../../definitions/conversationMessages'

// ============================================================================
// 富剪贴板复制（text/plain = 源 Markdown，text/html = 由源 Markdown 生成）
// ============================================================================

export interface CopyAnswersToClipboardParams {
  /** 回答源 Markdown 片段（每条 final_answer 的原始内容与 turnId） */
  readonly sources: readonly AnswerMarkdownCitationSource[]
  /** 复制片段 scope，编辑器粘贴时据此识别 Linnya 自己的富复制 */
  readonly copyScope: string
  /** 引用查找函数（注入以避免直接依赖 store） */
  readonly findCitationByRef: (turnId: string, ref: string) => ConversationCitation | null
  /** 生成 citationId（每次复制生成新的 CitationNode 实例） */
  readonly generateCitationId: () => string
  /** 对话域文案解析器（由 UI 按当前语言注入） */
  readonly conversationMessage: ConversationMessageResolver
}

export interface CopyAnswersToClipboardResult {
  /** 是否成功写入剪贴板 */
  success: boolean
  /** 实际是否写入了 text/html（富剪贴板） */
  wroteHtml: boolean
  /** 引用水合统计信息（可用于日志） */
  hydrationStats?: ConversationCitationHydrationStats
  /** 失败原因（成功时为空） */
  error?: string
}

export async function copyAnswersToClipboard(
  params: CopyAnswersToClipboardParams
): Promise<CopyAnswersToClipboardResult> {
  const { sources, copyScope, findCitationByRef, generateCitationId, conversationMessage } = params

  const markdown = sources.map(source => source.content).join('\n\n')
  if (!markdown.trim()) {
    return {
      success: false,
      wroteHtml: false,
      error: conversationMessage('conversation.turn.copy.noContent'),
    }
  }

  try {
    if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard?.write !== 'function') {
      // 没有富剪贴板能力时只写纯文本。
      await navigator.clipboard.writeText(markdown)
      return { success: true, wroteHtml: false }
    }

    const { citationHydration, stats } = collectAnswerMarkdownCitationHydration({
      sources,
      findCitationByRef,
    })
    const html = await getMarkdownClipboardHtmlPort().renderMarkdownClipboardHtml({
      markdown,
      citationHydration,
      generateCitationId,
    })
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([markdown], { type: 'text/plain' }),
        'text/html': new Blob([`<div data-linnya-copy-scope="${copyScope}">${html}</div>`], {
          type: 'text/html',
        }),
      }),
    ])
    return { success: true, wroteHtml: true, hydrationStats: stats }
  } catch (e) {
    console.error('[richClipboardActions] 复制回答失败:', e)
    return {
      success: false,
      wroteHtml: false,
      error: conversationMessage('conversation.turn.export.copyFailed'),
    }
  }
}

// ============================================================================
// 另存为工作区文档（从源 Markdown 直接导入，不经渲染 DOM）
// ============================================================================

export interface ExportAnswersAsDocumentParams {
  /** 回答源 Markdown 片段（每条 final_answer 的原始内容与 turnId） */
  readonly sources: readonly AnswerMarkdownCitationSource[]
  /** 引用查找函数（注入以避免直接依赖 store） */
  readonly findCitationByRef: (turnId: string, ref: string) => ConversationCitation | null
  /** 生成 citationId（每次导出生成新的 CitationNode 实例） */
  readonly generateCitationId: () => string
  /** 对话域文案解析器（由 UI 按当前语言注入） */
  readonly conversationMessage: ConversationMessageResolver
}

export async function exportAnswersAsDocument(
  params: ExportAnswersAsDocumentParams
): Promise<SaveTurnAnswerAsDocumentResult> {
  return saveTurnAnswerAsDocument(params)
}
