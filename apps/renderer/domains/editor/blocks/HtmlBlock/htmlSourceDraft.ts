import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { toRaw } from 'vue'
import { getBlockPosIndex } from '../../extensions/position/blockPosIndex'

// 草稿属于打开的文档，不属于一次 NodeView 挂载。外部快照可在编辑期间重建整个视图。
interface HtmlDraft {
  rootId: string
  element: HTMLElement
  submit: () => Promise<boolean>
  focus: () => void
}
export const htmlSourceDrafts = new WeakMap<Editor, HtmlDraft>()

/** 手动保存与切换文档要等同一次提交结束，不能只等鼠标失焦。 */
export async function flushHtmlSourceDraft(editor: Editor): Promise<boolean> {
  const draft = htmlSourceDrafts.get(toRaw(editor))
  return draft ? draft.submit() : true
}

export function htmlBlockView(view: EditorView, rootId: string) {
  const pos = getBlockPosIndex(view.state.doc).get(rootId)
  if (pos === undefined || view.state.doc.nodeAt(pos)?.firstChild?.type.name !== 'htmlBlock') return null
  const dom = view.nodeDOM(pos + 1)
  return dom instanceof HTMLElement ? dom : null
}

/** ProseMirror 完成视图更新后，外部快照替换的块重新接回草稿。原块已删除时仍保留复制和放弃入口。 */
export function restoreDetachedHtmlDraft(editor: Editor, view: EditorView) {
  const draft = htmlSourceDrafts.get(editor)
  if (!draft || view.dom.contains(draft.element)) return
  const target = htmlBlockView(view, draft.rootId)
  if (target) target.append(draft.element)
  else if (!draft.element.isConnected) {
    view.dom.after(draft.element)
    void draft.submit()
  }
}
