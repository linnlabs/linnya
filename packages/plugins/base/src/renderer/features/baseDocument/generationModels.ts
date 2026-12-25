import { computed, onMounted, onScopeDispose, shallowRef } from 'vue';
import { useLocalization } from '@app/localization';
import {
  openModelConfiguration,
  readGenerationAvailability,
  subscribeModelConfigurationChanges,
  type GenerationAvailability,
  type GenerationReadiness,
} from '@plugin/renderer/modelConfiguration';
import {
  BASE_DEFAULT_IMAGE_SHAPES,
  type BaseGenerationAvailability,
  type BaseGenerationSettings,
} from '../../../shared/definitions/generation';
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
  onMounted(() => {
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
  const availability: BaseGenerationAvailability = {
    get image() {
      const model = snapshot.value?.image;
      return model?.available ? { shape: model.shape } : null;
    },
    get textModelUnavailableReason() {
      return text.value;
    },
    get imageModelUnavailableReason() {
      return image.value;
    },
  };
  function settingsFromForm(
    settings: BaseGenerationSettings,
    previous?: BaseGenerationSettings
  ): BaseGenerationSettings {
    // 旧表单打开像素列也会给出默认 1:1。只替换这个占位值，保留已有像素值和用户显式选择的其他比例。
    if (
      settings.kind !== 'image' ||
      settings.shape.kind !== 'aspect_ratio' ||
      settings.shape.aspectRatio !== BASE_DEFAULT_IMAGE_SHAPES.aspect_ratio.aspectRatio ||
      availability.image?.shape !== 'size'
    )
      return settings;
    const shape =
      previous?.kind === 'image' && previous.shape.kind === 'size'
        ? previous.shape
        : BASE_DEFAULT_IMAGE_SHAPES.size;
    return { ...settings, shape };
  }
  return {
    availability,
    settingsFromForm,
    // 缺哪类模型就去哪一页；文字生成用的是主模型，即默认打开的“对话模型”。
    openSettings: (kind: BaseGenerationSettings['kind']) =>
      openModelConfiguration(kind === 'image' ? 'image_generation' : undefined),
  };
}
