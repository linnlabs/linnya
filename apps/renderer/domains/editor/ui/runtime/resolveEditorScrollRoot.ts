export interface EditorScrollRootOwner {
  readonly isDestroyed?: boolean
  readonly view?: { readonly dom?: Element | null } | null
}

/**
 * 只从当前编辑器或其正文节点向上找。独立文件的双轴视口可以嵌在文档里，
 * 两种视口必须一次匹配最近的祖先，否则会越过文件视口滚动下方的文档。
 * 挂载前不借用页面上的其他编辑器，虚拟化在 syncScrollRootReady 时重新解析。
 */
export function resolveEditorScrollRoot(owner: EditorScrollRootOwner | Element | null | undefined): HTMLElement | null {
  if (!owner) return null
  // Tiptap 销毁后读取 view.dom 会抛错，延迟执行的面板定位仍可能持有旧实例。
  const dom = owner instanceof Element ? owner : owner.isDestroyed ? null : owner.view?.dom
  const root = dom?.closest('.editor-shell, .text-file-editor-viewport')
  return root instanceof HTMLElement ? root : null
}
