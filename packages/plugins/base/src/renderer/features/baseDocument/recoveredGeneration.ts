import { errorToString, isRecord } from '@linnya/foundation';
import { useTimer } from '@linnya/renderer-ui';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { onMounted, shallowRef, watch } from 'vue';
import type { BaseRecoverableGenerationBatch } from '../../../shared/definitions/generation';
import { generationChanged } from '../../../shared/features/generation/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import type { BaseGridTableSource } from '../grid';

export function useRecoveredGeneration(table: () => BaseGridTableSource | undefined) {
  const batches = shallowRef<readonly BaseRecoverableGenerationBatch[]>([]);
  const error = shallowRef('');
  const timer = useTimer();
  onMounted(() =>
    watch(
      () => table()?.source.generation?.listRecoverable && table()?.containerId,
      (id, _, cleanup) => {
        const list = table()?.source.generation?.listRecoverable;
        batches.value = [];
        error.value = '';
        if (!list || !id) return;
        let sequence = 0;
        const read = async () => {
          const request = ++sequence;
          try {
            const next = await list(id);
            if (request !== sequence) return;
            batches.value = next;
            error.value = '';
          } catch (e) {
            if (request === sequence) error.value = errorToString(e);
          }
          if (
            request === sequence &&
            batches.value.some(
              b => b.progress.state === 'running' || b.progress.state === 'stopping'
            )
          )
            timer.start(read, 300);
        };
        const off = onRendererPluginPush(basePluginMeta.id, generationChanged, msg => {
          if (isRecord(msg) && msg.containerId === id) void read();
        });
        void read();
        cleanup(() => {
          sequence++;
          timer.cancel();
          off();
        });
      },
      { immediate: true }
    )
  );

  function clearError() {
    error.value = '';
  }

  return { batches, error, clearError };
}
