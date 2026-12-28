import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { markRemoteDocumentTransaction } from '../../../core/transactions/editorTransactionMeta'
import { readRootId } from '../functions/annotationAnchors'
import { readRootAnnotations } from '../functions/annotationDocumentState'
import { sameValue } from '../functions/mergeAnnotation'

/**
 * 只把合并好的批注显示出来，正文一个字不动：正文正和别处冲突，还不能跟着更新。
 * 只改批注这一项属性，修订显示、光标和撤销历史都不受影响。
 */
export function showMergedAnnotations(editor: Editor, merged: ProseMirrorNode): void {
  const roots = new Map(merged.content.content.map(root => [readRootId(root), root]))
  const transaction = editor.state.tr
  editor.state.doc.forEach((root, position) => {
    const next = roots.get(readRootId(root))
    if (!next) return
    const annotations = readRootAnnotations(next)
    if (!sameValue(annotations, readRootAnnotations(root))) transaction.setNodeAttribute(position, 'annotations', annotations)
  })
  if (transaction.docChanged) editor.view.dispatch(markRemoteDocumentTransaction(transaction))
}
