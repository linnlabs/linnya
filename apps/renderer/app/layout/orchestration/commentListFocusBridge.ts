/**
 * 顶栏评论入口按钮与文档窗格右侧评论列表之间的轻量焦点协调：
 * - 顶栏按钮经键盘打开列表时，右侧列表挂载后主动接收焦点；
 * - 在右侧列表按 Esc 关闭时，焦点回到当前文档所在窗格的顶栏评论按钮。
 */
let activeHeaderButtonGetter: (() => HTMLElement | null) | null = null;
let openedByKeyboard = false;

export function registerCommentHeaderButton(getter: () => HTMLElement | null): () => void {
  activeHeaderButtonGetter = getter;
  return () => {
    if (activeHeaderButtonGetter === getter) {
      activeHeaderButtonGetter = null;
    }
  };
}

export function focusCommentHeaderButton(): void {
  activeHeaderButtonGetter?.()?.focus();
}

export function markCommentListOpenedByKeyboard(): void {
  openedByKeyboard = true;
}

export function consumeCommentListOpenedByKeyboard(): boolean {
  if (!openedByKeyboard) return false;
  openedByKeyboard = false;
  return true;
}

export function clearCommentListOpenedByKeyboard(): void {
  openedByKeyboard = false;
}
