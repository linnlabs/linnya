import { reactive, readonly } from 'vue'
import type { ExternalMarkdownSummary } from '../definitions/externalMarkdown'

interface MarkdownSourceDialogState {
  visible: boolean
  markdown: string
  summary: ExternalMarkdownSummary | null
}

// 同一时间只有一个“Markdown 原文”弹窗；内容在打开时算好，弹窗只负责显示与复制。
const state = reactive<MarkdownSourceDialogState>({ visible: false, markdown: '', summary: null })

export const markdownSourceDialogState = readonly(state)

export function showMarkdownSourceDialog(markdown: string, summary: ExternalMarkdownSummary): void {
  state.markdown = markdown
  state.summary = summary
  state.visible = true
}

export function closeMarkdownSourceDialog(): void {
  state.visible = false
}
