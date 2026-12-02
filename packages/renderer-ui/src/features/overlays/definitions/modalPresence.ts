import type { ComputedRef } from 'vue';

/**
 * 弹窗由一个“可能为空”的值驱动时（例如正在编辑的条目）的显示状态。
 * 值变空后，最后一次的值保留到离场动画结束，弹窗里的内容不会在动画中途消失。
 */
export interface ModalPresence<T> {
  /** 弹窗正在显示或正在离场时的值；离场结束后才变为 null。挂载条件用它（`v-if`）。 */
  readonly retained: ComputedRef<T | null>;
  /** 来源值是否非空，传给 Modal 的 `isVisible`。 */
  readonly visible: ComputedRef<boolean>;
  /** 绑到 Modal 的 `after-leave`：离场结束时放下保留的值。 */
  readonly onAfterLeave: () => void;
}
