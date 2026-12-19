import { computed, type ComputedRef } from 'vue';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';

/** 一段最多先显示这么多；再多会把后面的项目挤出视野。 */
const VISIBLE_LIMIT = 4;

export interface CappedList<T> {
  readonly visible: ComputedRef<readonly T[]>;
  /** 收起时还有几项没显示；只多出一项时直接显示，不为一行加一个按钮。 */
  readonly hiddenCount: ComputedRef<number>;
  readonly expandable: ComputedRef<boolean>;
  readonly expanded: ComputedRef<boolean>;
  readonly toggle: () => void;
}

/** 展开状态记在页面的视图 store 里，点进别处再返回时还原。 */
export function useCappedList<T>(key: () => string, items: () => readonly T[]): CappedList<T> {
  const view = useWorkbenchViewStore();
  const expandable = computed(() => items().length > VISIBLE_LIMIT + 1);
  const expanded = computed(() => view.expanded.has(key()));
  const visible = computed(() => (expandable.value && !expanded.value ? items().slice(0, VISIBLE_LIMIT) : items()));
  const hiddenCount = computed(() => items().length - visible.value.length);
  return { visible, hiddenCount, expandable, expanded, toggle: () => view.toggle(key()) };
}
