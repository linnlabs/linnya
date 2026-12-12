import { shallowRef, watch } from 'vue';
import type { GenerationReferenceFields } from '../definitions/generationTypes';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';

export function useGridGenerationReferenceFields(
  table: () => BaseGridTableSource,
  relation: () => BaseGridColumn | undefined
) {
  const result = shallowRef<GenerationReferenceFields | null>(null);
  watch(
    [
      () => table().containerId,
      () => relation()?.id,
      () => relation()?.targetTagId,
      () => table().listReferenceImageFields,
    ],
    async ([containerId, columnId, , listFields], _previous, onCleanup) => {
      if (!columnId) {
        result.value = null;
        return;
      }
      if (!listFields) {
        result.value = { status: 'error' };
        return;
      }
      result.value = { status: 'loading' };
      let active = true;
      // 用户切换关系列或关闭弹窗后，旧响应不能替当前目标自动选列。
      onCleanup(() => {
        active = false;
      });
      try {
        const fields = await listFields(containerId, columnId);
        if (active) result.value = { status: 'ready', fields };
      } catch {
        if (active) result.value = { status: 'error' };
      }
    },
    { immediate: true }
  );
  return result;
}
