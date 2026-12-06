import type { EditorMessageResolver } from '../../../definitions/editorMessages'
import type { ExternalMarkdownSummary } from '../definitions/externalMarkdown'

/** 只列出这次真的发生了的差异；没有修订、图片、批注时不写空话。 */
export function readMarkdownSourceNotes(summary: ExternalMarkdownSummary, editorMessage: EditorMessageResolver): string[] {
  const notes: string[] = []
  if (summary.pendingBlocks > 0) notes.push(editorMessage('editor.markdownSource.pending', { count: summary.pendingBlocks }))
  if (summary.images > 0) notes.push(editorMessage('editor.markdownSource.images', { count: summary.images }))
  if (summary.missingImages > 0) notes.push(editorMessage('editor.markdownSource.missingImages', { count: summary.missingImages }))
  if (summary.annotations > 0) notes.push(editorMessage('editor.markdownSource.annotations', { count: summary.annotations }))
  return notes
}
