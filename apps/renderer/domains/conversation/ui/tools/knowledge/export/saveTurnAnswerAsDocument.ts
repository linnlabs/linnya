/**
 * @file saveTurnAnswerAsDocument.ts
 * @description 将对话轮次的回答源 Markdown 另存为工作区文档
 *
 * 设计原则：
 * - 以回答消息的原始 Markdown 为唯一正文来源，不再抽取对话渲染 DOM 的 HTML，
 *   避免把代码块角标、隐藏复制按钮文字、KaTeX 多份渲染文本及资源链接改写标题写进新文档；
 * - 复用 Citation domain 词法规则收集回答的完整来源快照，由工作区导入链物化为正式 CitationNode；
 * - 回答里的图片由后端按所属对话收进文档，收不进来的留成文字或链接，这里只转告张数；
 * - conversation domain 只通过 workspaceDocumentExportPort 表达“把源 Markdown 另存为文档”的意图。
 */

import MarkdownIt from 'markdown-it'
import { formatAgentTimestamp, normalizeWorkspaceNodeName, type ConversationCitation } from '@app/schemas'
import { projectMarkdownCitationTokens } from '@linnya/citation-domain/markdown-reference'
import {
  collectAnswerMarkdownCitationHydration,
  type AnswerMarkdownCitationSource,
} from '../../../../features/citation-presentation'
import { getWorkspaceDocumentExportPort } from '../../../../../../shared/ports/workspaceDocumentExportPort'
import type { ConversationMessageResolver } from '../../../../definitions/conversationMessages'

/**
 * 另存参数
 */
export interface SaveTurnAnswerAsDocumentParams {
  /** 回答源 Markdown 片段（每条 final_answer 的原始内容及其 turnId） */
  readonly sources: readonly AnswerMarkdownCitationSource[]
  /** 这条回答所属的对话；回答里的 `conversation:/` 图片只在它的工作目录里有意义 */
  readonly conversationId: string
  /** 引用查找函数（注入以避免直接依赖 store） */
  readonly findCitationByRef: (turnId: string, ref: string) => ConversationCitation | null
  /** 对话域文案解析器（由 UI / 编排层按当前语言注入） */
  readonly conversationMessage: ConversationMessageResolver
}

/**
 * 另存结果
 */
export interface SaveTurnAnswerAsDocumentResult {
  /** 是否成功 */
  success: boolean
  /** 文档 ID（成功时返回） */
  documentId?: string
  /** 没能带进文档的图片张数；全部带上时不出现 */
  omittedImageCount?: number
  /** 错误信息（失败时返回） */
  error?: string
  /** 水合统计信息（用于调试） */
  hydrationStats?: {
    total: number
    hydrated: number
    missing: Array<{ turnId: string; ref: string }>
  }
}

const titleParser = new MarkdownIt()

/**
 * 从回答内容中提取文档标题
 *
 * 策略（按优先级）：
 * 1. 回答里的第一个标题，任意级别（模型常从二、三级标题写起）；代码块里的 `#` 注释不是标题
 * 2. 兜底：`回答 - YYYY-MM-DD HHmm`（本地时间）
 */
function extractDocumentTitle(
  answerContent: string,
  conversationMessage: ConversationMessageResolver
): string {
  const tokens = titleParser.parse(answerContent, {})
  const headingIndex = tokens.findIndex(token => token.type === 'heading_open')
  if (headingIndex >= 0) {
    // 标题里的引用标记是正文来源，不应进入文件名。
    const title = projectMarkdownCitationTokens({
      markdown: tokens[headingIndex + 1].content,
      resolveRef: () => '',
    }).trim()
    if (title) return title
  }

  const stamp = formatAgentTimestamp(Date.now())
  return conversationMessage('conversation.turn.saveAsDocument.defaultTitle', {
    date: stamp.slice(0, 10),
    time: `${stamp.slice(11, 13)}${stamp.slice(14, 16)}`,
  })
}

/**
 * 将 Markdown 可能包含的内联语法清理为适合作为“工作区文件名”的纯文本。
 *
 * 约束（中文）：
 * - 工作区树节点名称应是纯文本，不应包含 Markdown 语法（例如 `**bold**`、`[text](url)`）
 * - 路径分隔符交给所有节点名共用的 normalizeWorkspaceNodeName；这里只另外剔除跨平台不安全的 : * ? " < > |
 */
function sanitizeWorkspaceDocumentName(raw: string): string {
  const input = raw.trim()
  if (!input) return ''

  let s = input

  // 1) 图片/链接：![alt](url) / [text](url) -> alt/text
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

  // 2) 行内代码：`code` -> code
  s = s.replace(/`([^`]+)`/g, '$1')

  // 3) 常见强调/删除线：**x**、__x__、*x*、_x_、~~x~~
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/__([^_]+)__/g, '$1')
  s = s.replace(/\*([^*]+)\*/g, '$1')
  s = s.replace(/_([^_]+)_/g, '$1')
  s = s.replace(/~~([^~]+)~~/g, '$1')

  // 4) 轻量去 HTML 标签（避免标题里混入 <em> 等）
  s = s.replace(/<[^>]+>/g, '')

  // 5) 剔除其余跨平台不安全字符，避免创建/展示异常
  s = s.replace(/[:*?"<>|]/g, ' ')

  // 6) 合并空白
  s = s.replace(/\s+/g, ' ')

  return normalizeWorkspaceNodeName(s)
}

/**
 * 将对话轮次的回答源 Markdown 另存为工作区文档
 */
export async function saveTurnAnswerAsDocument(
  params: SaveTurnAnswerAsDocumentParams
): Promise<SaveTurnAnswerAsDocumentResult> {
  const {
    sources,
    conversationId,
    findCitationByRef,
    conversationMessage,
  } = params

  const markdown = sources.map(source => source.content).join('\n\n')
  if (!markdown.trim()) {
    return {
      success: false,
      error: conversationMessage('conversation.turn.export.noContent'),
    }
  }

  try {
    // -------------------------------------------------------------------------
    // 步骤 1：从源 Markdown 解析正式 `[@ref]` 并收集完整引用快照
    // -------------------------------------------------------------------------
    const { citationHydration, stats } = collectAnswerMarkdownCitationHydration({
      sources,
      findCitationByRef,
    })

    if (stats.missing.length > 0) {
      console.warn('[saveTurnAnswerAsDocument] 以下引用未能水合（元数据缺失）:', stats.missing)
    }

    // -------------------------------------------------------------------------
    // 步骤 2：委托 workspace 导出端口，带着正文和引用来源一次建好文档
    // -------------------------------------------------------------------------
    // 文档名必须是纯文本（不带 Markdown 语法）
    const rawTitle = extractDocumentTitle(markdown, conversationMessage)
    const documentTitle = sanitizeWorkspaceDocumentName(rawTitle) || rawTitle

    const saveResult = await getWorkspaceDocumentExportPort().saveMarkdownAsDocument({
      name: documentTitle,
      markdown,
      citationHydration,
      // 没有图片语法的回答不需要对话目录，请求保持最小。
      ...(markdown.includes('![') ? { imageConversationId: conversationId } : {}),
    })

    if (!saveResult.success) {
      console.error('[saveTurnAnswerAsDocument] workspace 文档导出失败:', saveResult.error)
      return {
        success: false,
        documentId: saveResult.documentId,
        error: conversationMessage('conversation.turn.saveAsDocument.failed'),
        hydrationStats: stats,
      }
    }

    return {
      success: true,
      documentId: saveResult.documentId,
      ...(saveResult.omittedImageCount ? { omittedImageCount: saveResult.omittedImageCount } : {}),
      hydrationStats: stats,
    }
  } catch (error) {
    console.error('[saveTurnAnswerAsDocument] 另存失败:', error)
    return {
      success: false,
      error: conversationMessage('conversation.turn.saveAsDocument.failed'),
    }
  }
}
