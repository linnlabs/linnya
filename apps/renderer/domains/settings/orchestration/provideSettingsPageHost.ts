import { provide, type Ref } from 'vue';
import { SETTINGS_PAGE_HOST, type SettingsPageLeaveCheck } from '../definitions/settingsPageHost';

/**
 * 设置壳调用：把页面能力交给当前设置页，并返回统一的离开入口。
 * 关闭设置、切换页面、别处请求打开另一页都要经过 `leavePage`，页面登记的检查才不会被绕过。
 */
export function provideSettingsPageHost(scrollElement: Readonly<Ref<HTMLElement | null>>) {
  let leaveCheck: SettingsPageLeaveCheck | null = null;
  let checking = false;

  provide(SETTINGS_PAGE_HOST, {
    registerLeaveCheck(check) {
      leaveCheck = check;
      return () => {
        if (leaveCheck === check) leaveCheck = null;
      };
    },
    scrollElement,
  });

  async function runLeaveCheck(check: SettingsPageLeaveCheck, leave: () => void): Promise<void> {
    // 上一次确认还没作答时，新的离开请求作废，避免叠出多个确认框。
    if (checking) return;
    checking = true;
    try {
      if (await check()) leave();
    } finally {
      checking = false;
    }
  }

  /** 页面没有登记检查时当场离开。 */
  function leavePage(leave: () => void): void {
    if (leaveCheck) {
      void runLeaveCheck(leaveCheck, leave);
      return;
    }
    leave();
  }

  return { leavePage };
}
