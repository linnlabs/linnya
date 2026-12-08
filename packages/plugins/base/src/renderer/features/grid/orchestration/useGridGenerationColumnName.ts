import { errorToString } from '@linnya/foundation';
import { shallowRef, watch, type Ref } from 'vue';
import type { BaseGridTableSource } from '../definitions/gridTypes';

export function useGridGenerationColumnName(
  table: () => BaseGridTableSource,
  candidates: () => readonly string[] | null,
  name: Ref<string>
) {
  const loading = shallowRef(false);
  const error = shallowRef('');
  watch(
    [() => table().containerId, () => table().suggestGenerationColumnName, candidates],
    async ([containerId, suggest, names], _previous, onCleanup) => {
      loading.value = false;
      error.value = '';
      if (!names) return;
      if (!suggest) {
        // 独立开发夹具使用自己的列数据源，不接入宿主字段库。
        name.value = names[0];
        return;
      }
      name.value = '';
      loading.value = true;
      let active = true;
      // 切换生成类型或手动填写名称后，旧建议不能覆盖当前草稿。
      onCleanup(() => { active = false; });
      try {
        const available = await suggest(containerId, names);
        if (active) name.value = available ?? '';
      } catch (cause) {
        if (active) error.value = errorToString(cause);
      } finally {
        if (active) loading.value = false;
      }
    },
    { immediate: true }
  );
  return { loading, error };
}
