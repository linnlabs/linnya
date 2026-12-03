import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';

/**
 * 别处请求“打开添加模型时直接进入自定义 API 的某类能力表单”的一次性导航意图。
 *
 * 中文说明：设置弹窗只认 tab ID，页内位置由本 feature 自己持有；
 * 意图在“添加模型”页挂载时被读走并清空，下次手动打开仍回到首屏入口。
 */
export const useCustomModelRegistrationEntryStore = defineStore(
  'customModelRegistrationEntry',
  () => {
    const requestedModelKind = ref<CustomCapabilityModelKind | null>(null);

    function request(modelKind: CustomCapabilityModelKind): void {
      requestedModelKind.value = modelKind;
    }

    function clear(): void {
      requestedModelKind.value = null;
    }

    return { requestedModelKind, request, clear };
  }
);
