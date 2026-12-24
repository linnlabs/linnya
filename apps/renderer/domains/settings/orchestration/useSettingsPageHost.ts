import { inject, nextTick, onBeforeUnmount, watch } from 'vue';
import {
  SETTINGS_PAGE_HOST,
  type SettingsPageHost,
  type SettingsPageLeaveCheck,
} from '../definitions/settingsPageHost';

function requireSettingsPageHost(): SettingsPageHost {
  const host = inject(SETTINGS_PAGE_HOST);
  if (!host) throw new Error('[settings] 只能在设置窗的页面组件里使用');
  return host;
}

/** 设置页有未保存内容时登记离开前检查；页面卸载时自动解除。 */
export function useSettingsPageLeaveCheck(check: SettingsPageLeaveCheck): void {
  onBeforeUnmount(requireSettingsPageHost().registerLeaveCheck(check));
}

/**
 * 设置页内部在列表和子页之间切换时管滚动位置：进子页从顶部开始，返回列表回到原来的位置。
 * 列表和子页共用设置壳的同一个滚动容器，不处理的话子页会停在列表滚到的地方。
 */
export function useSettingsSubpageScroll(isSubpage: () => boolean): void {
  const { scrollElement } = requireSettingsPageHost();
  let listScrollTop = 0;

  // 默认在界面更新之前触发：列表还没收起，这时读到的才是用户离开时的位置。
  watch(isSubpage, async (entering) => {
    if (entering) listScrollTop = scrollElement.value?.scrollTop ?? 0;
    await nextTick();
    if (scrollElement.value) scrollElement.value.scrollTop = entering ? 0 : listScrollTop;
  });
}
