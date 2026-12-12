import { watch } from 'vue';
import { floatingNoticeLift } from '../functions/floatingNoticeLift';

/** 提示层上移量写在这个 CSS 变量上，提示层的 inset 读它（见 baseGrid.css 与 baseTable.css）。 */
export const FLOATING_NOTICE_LIFT_VAR = '--base-floating-notice-lift';

/** 提示层里的提示条（renderer-ui 的 NotificationBar 根元素）。 */
const NOTICE_SELECTOR = '.notification-bar';

interface FloatingNoticeLiftSource {
  /** Agent 审阅条根元素；没有审阅时为 null。 */
  readonly review: () => HTMLElement | null;
  /** 提示条所在的浮层（铺满表格区的绝对定位层）。 */
  readonly layer: () => HTMLElement | null;
}

/**
 * 让表格底部的提示条和 Agent 审阅条不互相遮挡：宽度够时并排，不够时把提示层抬到审阅条上方。
 *
 * 上移量直接写到提示层的 style 上，而不是经响应式状态再渲染：测量时读到的位置必须已经带着当前上移量，
 * 否则在 Vue 尚未刷新样式的间隙里重复测量会把上移量叠加两次。提示层本身没有 :style 绑定，不会被覆盖。
 *
 * 触发重新测量的时机：表格区宽度变化（提示层尺寸随之变化）、审阅条展开或收起、提示条出现、消失或换文字，
 * 以及提示条入场动画结束（动画期间带有位移，结束后按静止位置再算一次）。
 */
export function useFloatingNoticeLift(source: FloatingNoticeLiftSource): void {
  watch(
    [source.review, source.layer],
    ([review, layer], _previous, onCleanup) => {
      if (!layer) return;
      if (!review) {
        layer.style.removeProperty(FLOATING_NOTICE_LIFT_VAR);
        return;
      }
      let applied = 0;
      const measure = () => {
        const notice = layer.querySelector(NOTICE_SELECTOR);
        const next = floatingNoticeLift(
          review.getBoundingClientRect(),
          notice ? notice.getBoundingClientRect() : null,
          applied
        );
        if (next === applied) return;
        applied = next;
        if (next === 0) layer.style.removeProperty(FLOATING_NOTICE_LIFT_VAR);
        else layer.style.setProperty(FLOATING_NOTICE_LIFT_VAR, `${next}px`);
      };
      const resize = new ResizeObserver(measure);
      resize.observe(review);
      resize.observe(layer);
      const mutation = new MutationObserver(measure);
      mutation.observe(layer, { childList: true, subtree: true, characterData: true });
      layer.addEventListener('transitionend', measure);
      measure();
      onCleanup(() => {
        resize.disconnect();
        mutation.disconnect();
        layer.removeEventListener('transitionend', measure);
        layer.style.removeProperty(FLOATING_NOTICE_LIFT_VAR);
      });
    },
    { immediate: true, flush: 'post' }
  );
}
