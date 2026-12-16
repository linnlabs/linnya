import { errorToString } from '@linnya/foundation';
import { computed, shallowRef, watch, type Ref } from 'vue';
import type { BaseGridTableSource } from '../definitions/gridTypes';

export function useGridGenerationColumnName(
  table: () => BaseGridTableSource,
  candidates: () => readonly string[] | null,
  name: Ref<string>
) {
  const pending = shallowRef<Promise<void> | null>(null);
  const error = shallowRef('');
  watch(
    [() => table().containerId, () => table().suggestGenerationColumnName, candidates],
    ([containerId, suggest, names], _previous, onCleanup) => {
      pending.value = null;
      error.value = '';
      if (!names) return;
      if (!suggest) {
        // 独立开发夹具使用自己的列数据源，不接入宿主字段库。
        name.value = names[0];
        return;
      }
      let active = true;
      // 切换生成类型或手动填写名称后，旧建议不能覆盖当前草稿。
      onCleanup(() => { active = false; });
      // 查询期间保留原名称，查到后一次换好。先清空再填入会让名称栏和提交按钮各闪一下。
      const request = (async () => {
        try {
          const available = await suggest(containerId, names);
          if (active) name.value = available ?? '';
        } catch (cause) {
          if (!active) return;
          name.value = '';
          error.value = errorToString(cause);
        } finally {
          if (active) pending.value = null;
        }
      })();
      pending.value = request;
    },
    { immediate: true }
  );
  return {
    /** 还没有可显示的名称。已有名称时后台换名不算加载中。 */
    loading: computed(() => pending.value !== null && !name.value),
    error,
    /** 正在进行的查询。提交前要等它结束，否则会用上一个生成类型的名称建列。 */
    pending,
  };
}
