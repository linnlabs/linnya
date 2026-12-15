/**
 * 当前 Editor 正文所在的滚动容器。
 *
 * 中文说明：
 * - 只按 Editor 自己的 DOM 往上找最近的 `.editor-shell`。工作台外层也有一个同名但不滚动的
 *   `.editor-shell`，而且在文档顺序里排在前面，全局 `document.querySelector` 拿到的永远是它；
 *   虚拟化引擎曾因此把滚动监听挂到外层，长文档滚动后正文一直是空白占位。
 * - 正文还没挂进文档时返回 null，不兜底。调用方在容器就绪后再取一次（见 syncScrollRootReady），
 *   不要为了“先拿到一个”改回全局查询。
 */
export interface EditorScrollRootOwner {
  readonly view?: { readonly dom?: Element | null } | null
}

export function resolveEditorScrollRoot(editor: EditorScrollRootOwner | null | undefined): HTMLElement | null {
  const shell = editor?.view?.dom?.closest('.editor-shell')
  return shell instanceof HTMLElement ? shell : null
}
