/**
 * 布局导航离开前的确认端口。
 *
 * - 谁登记：持有未保存草稿的整页或视图（如自定义 Agent 编辑页）在进入编辑态时调用 `registerNavigationLeaveGuard`。
 * - 什么时候解除：离开编辑态或组件卸载（`onBeforeUnmount`）时调用返回的解除函数；解除后不再拦截。
 * - 谁调用：`app/layout/orchestration/workspaceNavigation.ts` 在离开当前画面前调用 `confirmNavigationCanLeave`，
 *   无需在侧栏、顶栏、快捷键等每个入口重复判断。
 */

export type NavigationLeaveGuard = () => boolean | Promise<boolean>;

const guards: NavigationLeaveGuard[] = [];
let confirming = false;

export function hasNavigationLeaveGuards(): boolean {
  return guards.length > 0;
}

export function registerNavigationLeaveGuard(guard: NavigationLeaveGuard): () => void {
  guards.push(guard);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const index = guards.lastIndexOf(guard);
    if (index !== -1) guards.splice(index, 1);
  };
}

/**
 * 询问所有已登记的离开拦截器（后进先出）；任一返回 false 即阻止本次导航。
 * 若上一次确认框尚未作答，新的离开请求直接返回 false，避免叠出多个确认框。
 */
export async function confirmNavigationCanLeave(): Promise<boolean> {
  if (guards.length === 0) return true;
  if (confirming) return false;
  confirming = true;
  try {
    const snapshot = [...guards].reverse();
    for (const guard of snapshot) {
      if (!guards.includes(guard)) continue;
      const allowed = await guard();
      if (!allowed) return false;
    }
    return true;
  } finally {
    confirming = false;
  }
}

export function resetNavigationLeaveGuardsForTest(): void {
  guards.length = 0;
  confirming = false;
}
