import { computed, onMounted, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { useTimer } from '@linnya/renderer-ui';
import type { SettingsMessageResolver } from '@/domains/settings/public';
import type { OllamaModelRegistrationFormValues } from '../definitions/ollamaModelRegistrationForm';
import { resolveOllamaModelDiscoveryErrorPresentation } from '../functions/ollamaModelDiscoveryErrorPresentation';
import { createOllamaModelDiscoveryPort } from '../infrastructure/ollamaModelDiscoveryPort';

export function useOllamaModelDiscovery(
  form: Ref<OllamaModelRegistrationFormValues>,
  message: SettingsMessageResolver
) {
  const discoveryPort = createOllamaModelDiscoveryPort();
  const availableModels = shallowRef<readonly string[]>([]);
  const refreshError = ref<string | null>(null);
  const activeRequest = shallowRef<AbortController>();
  const modelsLoading = computed(() => activeRequest.value !== undefined);
  const refreshTimer = useTimer();
  let resolvedUrl: string | undefined = form.value.serviceUrl;

  function cancelRequest(): void {
    const request = activeRequest.value;
    activeRequest.value = undefined;
    request?.abort();
  }

  function resetDiscovery(): void {
    refreshTimer.cancel();
    cancelRequest();
    availableModels.value = [];
    refreshError.value = null;
    form.value.endpointModelId = '';
  }

  async function refreshModels(): Promise<void> {
    const serviceUrl = form.value.serviceUrl;
    resetDiscovery();
    if (!serviceUrl) {
      refreshError.value = message('settings.addModel.ollama.urlRequired');
      return;
    }

    const request = new AbortController();
    activeRequest.value = request;
    try {
      const models = await discoveryPort.listModels(serviceUrl, request.signal);
      // 即使旧请求已经取到响应，也只有当前请求能更新列表和失焦刷新标记。
      if (activeRequest.value !== request) return;
      availableModels.value = models;
      if (models.length === 0) refreshError.value = message('settings.addModel.ollama.noModels');
      resolvedUrl = serviceUrl;
    } catch (error: unknown) {
      if (activeRequest.value === request) {
        refreshError.value = resolveOllamaModelDiscoveryErrorPresentation(error, message);
      }
    } finally {
      if (activeRequest.value === request) activeRequest.value = undefined;
    }
  }

  function handleUrlBlur(): void {
    if (form.value.serviceUrl === resolvedUrl || modelsLoading.value) return;
    refreshTimer.start(() => void refreshModels(), 500);
  }

  watch(() => form.value.serviceUrl, () => {
    // 地址一变，旧模型就无法与当前地址一起提交，无需等到失焦才失效。
    resolvedUrl = undefined;
    resetDiscovery();
  }, { flush: 'sync' });
  onMounted(() => void refreshModels());
  onScopeDispose(cancelRequest);

  return { availableModels, modelsLoading, refreshError, refreshModels, handleUrlBlur };
}
