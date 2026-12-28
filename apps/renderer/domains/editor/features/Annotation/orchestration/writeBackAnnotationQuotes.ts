import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { readAnnotationAnchors } from '../extensions/AnnotationAnchorExtension'
import { applyQuotes, createQuoteTransaction, readCurrentQuotes } from '../functions/annotationQuoteUpdates'

/**
 * 保存前把变了的原文写回文档，随正文一起落库。
 *
 * 标成内部事务：它不是用户编辑，不进撤销，也不能把文档重新标成未保存，否则保存会触发下一次保存。
 */
export function writeBackAnnotationQuotes(editor: Editor, baseline: ProseMirrorNode): void {
  const { state } = editor
  const transaction = createQuoteTransaction(state, readCurrentQuotes(state.doc, readAnnotationAnchors(state), () => baseline))
  if (transaction) editor.view.dispatch(transaction.setMeta('internal', true).setMeta('addToHistory', false))
}

/**
 * 接受、拒绝修订时，正文与原文必须在同一个版本里变：提交的正文 `baseline` 直接带上按决定后的
 * 正文 `decided` 算出的原文，不先写进编辑器，决定失败时屏幕上什么都不变。
 */
export function withDecidedAnnotationQuotes(editor: Editor, baseline: ProseMirrorNode, decided: () => ProseMirrorNode): ProseMirrorNode {
  const { state } = editor
  return applyQuotes(baseline, readCurrentQuotes(state.doc, readAnnotationAnchors(state), decided))
}

/**
 * 复制、创建副本带走的几段。正文改过但还没保存时，批注存着的原文是旧的，换成现在的，
 * 副本里才找得到那几个字。
 */
export function withCurrentAnnotationQuotes(editor: Editor, roots: readonly ProseMirrorNode[]): readonly ProseMirrorNode[] {
  const copied = editor.schema.topNodeType.create(null, roots)
  return withDecidedAnnotationQuotes(editor, copied, () => copied).content.content
}
