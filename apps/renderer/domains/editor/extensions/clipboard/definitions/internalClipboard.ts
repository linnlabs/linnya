/**
 * Linnya 内部复制粘贴的原样内容（ProseMirror Slice JSON）。
 * 用自定义类型写进剪贴板：Chromium 把它放在自己的私有剪贴板格式里，外部应用读不到，
 * 所以批注、图片身份这些只属于 Linnya 的内容不会出现在外部应用的文字或 HTML 里。
 */
export const INTERNAL_SLICE_MIME = 'application/x-linnya-editor-slice'

export interface InternalSlicePayload {
  readonly version: 1
  readonly slice: unknown
}
