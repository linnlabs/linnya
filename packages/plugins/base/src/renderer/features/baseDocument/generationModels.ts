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

export function useGenerationModels() {
  const { t, message } = useLocalization();
  const snapshot = shallowRef<GenerationAvailability>();
  let revision = 0;
  let unsubscribe: (() => void) | undefined;
  async function refresh() {
    const current = ++revision;
    const next = await readGenerationAvailability();
    // 设置页可以连续更换模型。慢到的旧目录不能替换刚选好的配置。
    if (current === revision) snapshot.value = next;
  }
  onBeforeMount(() => {
    unsubscribe = subscribeModelConfigurationChanges(refresh);
    void refresh();
  });
  onScopeDispose(() => {
    revision++;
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
