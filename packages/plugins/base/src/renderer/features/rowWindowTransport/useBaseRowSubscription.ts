import type { BaseRowChange, BaseRowWindowSource } from '@plugin/base/shared';
import { watch, type Ref } from 'vue';

export function useBaseRowSubscription(
  table: Ref<{ readonly source: BaseRowWindowSource; readonly containerId: string }>,
  receive: (change: BaseRowChange) => void,
  enabled: () => boolean = () => true
): void {
  watch(
    [() => table.value.source, () => table.value.containerId, enabled],
    ([source, id, active], _, cleanup) => {
      if (active) cleanup(source.subscribe(id, receive));
    },
    { immediate: true }
  );
}
