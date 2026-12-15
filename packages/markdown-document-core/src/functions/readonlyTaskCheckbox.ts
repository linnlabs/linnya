/**
 * 只读任务列表复选框的共享属性与交互守卫：
 * - 不使用 `disabled`，避免浏览器灰显原生复选框，保持与编辑态和位图一致的外观；
 * - 用 `tabindex="-1"` 阻断键盘顺序聚焦，`aria-readonly="true"` 向读屏声明只读并保留原生勾选状态；
 * - 拦截点击与空格/回车切换，防止只读表面（含读屏指令或脚本触发）改写未保存状态。
 */
export const READONLY_TASK_CHECKBOX_ATTRIBUTES = {
  tabindex: '-1',
  'aria-readonly': 'true',
} as const;

export function syncReadonlyTaskCheckbox(checkbox: HTMLInputElement, readonly: boolean): void {
  if (readonly) {
    checkbox.tabIndex = -1;
    checkbox.setAttribute('aria-readonly', 'true');
  } else {
    checkbox.removeAttribute('tabindex');
    checkbox.removeAttribute('aria-readonly');
  }
}

export function guardReadonlyTaskCheckbox(
  checkbox: HTMLInputElement,
  isReadonly: () => boolean,
): void {
  checkbox.addEventListener('click', event => {
    if (isReadonly()) event.preventDefault();
  });
  checkbox.addEventListener('keydown', event => {
    if (isReadonly() && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
    }
  });
}
