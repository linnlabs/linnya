import { Slice } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { remapPastedAnnotations } from '../../../features/Annotation/runtime'
import { INTERNAL_SLICE_MIME } from '../definitions/internalClipboard'

function readPayloadSlice(view: EditorView, raw: string): Slice | null {
  try {
    const payload: unknown = JSON.parse(raw)
    if (typeof payload !== 'object' || payload === null || Reflect.get(payload, 'version') !== 1) return null
    return Slice.fromJSON(view.state.schema, Reflect.get(payload, 'slice'))
  } catch (error) {
    // 复制后升级了应用、结构对不上时会到这里：照常走 HTML 粘贴，并留下原因。
    console.warn('[InternalSlicePaste] 内部原样内容无法还原，改用 HTML 粘贴', error)
    return null
  }
}

/**
 * Linnya 内部粘贴：直接还原复制时的根块（图片、批注、表格结构原样），不经过外部用的 Markdown/HTML。
 * 仍依次执行各块注册的 transformPasted（图片、引用、文献身份换新），再定批注的编号。
 */
export function handleInternalSlicePaste(view: EditorView, event: ClipboardEvent): boolean {
  const raw = event.clipboardData?.getData(INTERNAL_SLICE_MIME) ?? ''
  if (!raw) return false
  // 代码块里只收纯文字，交给默认逻辑。
  if (view.state.selection.$from.parent.type.spec.code) return false
  const parsed = readPayloadSlice(view, raw)
  if (!parsed) return false
  let slice = parsed
  view.someProp('transformPasted', transform => {
    // 第三个参数表示“按纯文本粘贴”；这里是结构化内容。
    slice = transform(slice, view, false)
  })
  slice = remapPastedAnnotations(slice, view.state, view.state.tr.deleteSelection().doc)
  event.preventDefault()
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
  return true
}
