import { describe, expect, it, vi } from 'vitest';
import { computed, effectScope, nextTick, ref } from 'vue';
import { useContextWindowUsagePresentation } from './useContextWindowUsagePresentation';

const apiFetch = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => 'http://localhost',
  apiFetch,
}));

describe('上下文用量估算与历史首开', () => {
  it('连续切换历史时保留加载态，只为最终会话和最新模型发起一次估算', async () => {
    apiFetch.mockResolvedValue(Response.json(null));
    const conversation = ref('a');
    const loading = ref<string | null>('a');
    const model = ref('first');
    const revision = ref<number | null>(null);
    const scope = effectScope();
    const usage = scope.run(() => useContextWindowUsagePresentation({
      conversationId: computed(() => conversation.value),
      historyLoadingConversationId: computed(() => loading.value),
      modelId: computed(() => model.value),
      agentId: computed(() => null),
      revision: computed(() => revision.value),
      busy: computed(() => false),
      runId: computed(() => undefined),
      liveMessages: computed(() => []),
    }));
    try {
      expect(usage?.value.status).toBe('loading');
      conversation.value = 'b';
      loading.value = 'b';
      await nextTick();
      model.value = 'latest';
      revision.value = 1;
      await nextTick();
      expect(apiFetch).not.toHaveBeenCalled();
      loading.value = null;
      await vi.waitFor(() => expect(usage?.value.status).toBe('hidden'));
      expect(apiFetch).toHaveBeenCalledOnce();
      expect(apiFetch.mock.calls[0]?.[0]).toBe('http://localhost/api/v1/conversation/b/context-usage?model_id=latest');
    } finally {
      scope.stop();
    }
  });
});
