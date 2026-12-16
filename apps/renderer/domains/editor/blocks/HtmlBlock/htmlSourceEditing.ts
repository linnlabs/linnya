import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { VueRenderer } from '@tiptap/vue-3'
import { markRaw, nextTick, toRaw } from 'vue'
import { isMarkdownChartSpecInvalidError, MarkdownImageInvalidError } from '@app/schemas'
import type { EditorMessageKey } from '../../definitions/editorMessages'
import { getBlockPosIndex } from '../../extensions/position/blockPosIndex'
import { applyRenderVirtualizationKeepAliveCommand } from '../../features/RenderVirtualization'
import { createTextFileEditor } from '../../features/text-file-editing'
import { resolveCurrentEditorMessage } from '../../functions/resolveCurrentEditorMessage'
import { serializeEditorMutation } from '../../shared/orchestration/serializeEditorMutation'
import { commitHtmlBlockSource, readHtmlBlockSource } from './htmlBlockSource'
import HtmlSourceEditor from './ui/HtmlSourceEditor.vue'
import { htmlSourceDrafts } from './htmlSourceDraft'

function blockView(view: EditorView, rootId: string) {
  const pos = getBlockPosIndex(view.state.doc).get(rootId)
  if (pos === undefined || view.state.doc.nodeAt(pos)?.firstChild?.type.name !== 'htmlBlock') return null
  const dom = view.nodeDOM(pos + 1)
  return dom instanceof HTMLElement ? dom : null
}

/** ProseMirror 完成视图更新后，外部快照替换的块重新接回草稿。原块已删除时仍保留复制和放弃入口。 */
export function restoreDetachedHtmlDraft(editor: Editor, view: EditorView) {
  const draft = htmlSourceDrafts.get(editor)
  if (!draft || view.dom.contains(draft.element)) return
  const target = blockView(view, draft.rootId)
  if (target) target.append(draft.element)
  else if (!draft.element.isConnected) {
    view.dom.after(draft.element)
    void draft.submit()
  }
}

export async function editHtmlSource(instance: Editor, rootId: string): Promise<void> {
  const editor = toRaw(instance)
  const active = htmlSourceDrafts.get(editor)
  if (active && (active.rootId === rootId || !await active.submit())) {
    active.focus()
    return
  }
  const original = readHtmlBlockSource(editor, rootId)
  const host = blockView(editor.view, rootId)
  if (original === null || !host) return
  const code = createTextFileEditor({
    content: original, label: resolveCurrentEditorMessage('editor.htmlBlock.edit'),
    readonly: false, language: 'html', scrollMode: 'block',
    onChange: () => renderer.updateProps({ failure: null }),
  })
  let composing = false
  let finishAfterComposition = false
  let pending: Promise<boolean> | null = null
  const keepAlive = (active: boolean) => applyRenderVirtualizationKeepAliveCommand({
    legacyTarget: editor.view.dom, command: { blockId: rootId, reason: 'interaction-open' }, active,
  })
  function close() {
    htmlSourceDrafts.delete(editor)
    document.removeEventListener('pointerdown', outside, true)
    editor.off('destroy', close)
    keepAlive(false)
    renderer.destroy()
    code.destroy()
  }
  function fail(failure: EditorMessageKey): false {
    renderer.updateProps({ failure })
    return false
  }
  async function commit() {
    const source = code.state.doc.textContent
    if (source !== original) {
      if (readHtmlBlockSource(editor, rootId) !== original) return fail('editor.htmlBlock.conflict')
      try {
        if (!await commitHtmlBlockSource(editor, rootId, source)) return fail('editor.htmlBlock.conflict')
      } catch (error) {
        if (error instanceof MarkdownImageInvalidError) return fail('editor.htmlBlock.invalidImage')
        if (isMarkdownChartSpecInvalidError(error)) return fail('editor.htmlBlock.invalidChart')
        return fail('editor.htmlBlock.invalid')
      }
    }
    close()
    return true
  }
  function submit(): Promise<boolean> {
    if (pending) return pending
    if (composing) return Promise.resolve(fail('editor.htmlBlock.composing'))
    // 与正文刷新、审阅共用队列。解析期间锁住这份草稿，避免关闭时漏掉较晚的输入。
    pending = serializeEditorMutation(editor, commit).finally(() => {
      pending = null
      if (!code.isDestroyed) code.setEditable(true, false)
    })
    code.setEditable(false, false)
    return pending
  }
  function outside(event: Event) {
    if (event.target instanceof Node && renderer.element?.contains(event.target)) return
    finish()
  }
  function finish() {
    if (composing) finishAfterComposition = true
    else void submit()
  }
  async function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || composing || event.keyCode === 229) return
    event.preventDefault()
    if (await submit()) editor.view.focus()
  }
  const renderer = new VueRenderer(HtmlSourceEditor, {
    editor, props: { code: markRaw(code), discard: close, onKey, failure: null },
  })
  const element = renderer.element
  if (!(element instanceof HTMLElement)) throw new Error('HTML 源码编辑器未挂载')
  const focus = () => code.view.focus()
  htmlSourceDrafts.set(editor, { rootId, element, submit, focus })
  editor.on('destroy', close)
  host.append(element)
  keepAlive(true)
  element.addEventListener('compositionstart', () => { composing = true })
  element.addEventListener('compositionend', () => {
    composing = false
    if (finishAfterComposition) {
      finishAfterComposition = false
      void submit()
    }
  })
  element.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) finish()
  })
  document.addEventListener('pointerdown', outside, true)
  await nextTick()
  focus()
}
