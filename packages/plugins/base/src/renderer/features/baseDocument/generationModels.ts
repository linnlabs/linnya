import { computed, onBeforeMount, onScopeDispose, shallowRef } from 'vue';
import { useLocalization } from '@app/localization';
import {
  openModelConfiguration,
  readGenerationAvailability,
  subscribeModelConfigurationChanges,
  type GenerationAvailability,
  type GenerationReadiness,
} from '@plugin/renderer/modelConfiguration';
import { baseText } from '../localization/messages';

// 预检会同步宿主模型目录，同步本身也会通知所有打开的表。各页面共享这一次正在读取的快照。
let pending: Promise<GenerationAvailability> | undefined;
function readSnapshot() {
  pending ??= readGenerationAvailability().finally(() => {
    pending = undefined;
  });
  return pending;
}

export function useGenerationModels() {
  const { t, message } = useLocalization();
  const snapshot = shallowRef<GenerationAvailability>();
  let closed = false;
  let unsubscribe: (() => void) | undefined;
  async function refresh() {
    const next = await readSnapshot();
    if (!closed) snapshot.value = next;
  }
  onBeforeMount(() => {
    unsubscribe = subscribeModelConfigurationChanges(refresh);
    void refresh();
  });
  onScopeDispose(() => {
    closed = true;
    unsubscribe?.();
  });
  function unavailable(model?: GenerationReadiness) {
    if (!model) return t(baseText('base.generation.checking'));
    return model.available ? null : message(model.messageKey, model.reason);
  }
  // 网格保持同一个数据源，单独响应预检结果和语言变化。
  const text = computed(() => unavailable(snapshot.value?.text));
  const image = computed(() => unavailable(snapshot.value?.image));
  return {
    availability: {
      get textModelUnavailableReason() {
        return text.value;
      },
      get imageModelUnavailableReason() {
        return image.value;
      },
    },
    openSettings: openModelConfiguration,
  };
}
