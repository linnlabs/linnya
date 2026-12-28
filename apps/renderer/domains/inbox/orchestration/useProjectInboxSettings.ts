import { onScopeDispose, ref, watch, type Ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import { inboxClient } from '../adapters/inboxClient';
import type { InboxSettings } from '../definitions/inbox';
import type { InboxMessageResolver } from '../definitions/inboxMessages';

export interface UseProjectInboxSettingsOptions {
  readonly visible: Readonly<Ref<boolean>>;
  readonly projectId: Readonly<Ref<string | null>>;
  readonly message: InboxMessageResolver;
}

/**
 * 单个项目的来件设置控制器：通过既有 `list(limit=1)` 读取当前设置，通过 `configure` 更新静音与默认送达对话。
 * 切换项目或关闭弹窗时立即作废在途响应，确保不同项目的配置严格隔离。
 */
export function useProjectInboxSettings(options: UseProjectInboxSettingsOptions) {
  const settings = ref<InboxSettings>({ muted: false, conversation_id: null });
  const loadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const loadError = ref('');
  const saving = ref(false);
  const saveError = ref('');

  let requestGeneration = 0;

  function isCurrent(generation: number, projectId: string): boolean {
    return generation === requestGeneration
      && options.visible.value
      && options.projectId.value === projectId;
  }

  function reset(): void {
    requestGeneration += 1;
    settings.value = { muted: false, conversation_id: null };
    loadState.value = 'idle';
    loadError.value = '';
    saving.value = false;
    saveError.value = '';
  }

  async function load(): Promise<void> {
    const projectId = options.projectId.value?.trim() ?? '';
    if (!options.visible.value || !projectId) {
      reset();
      return;
    }
    if (!inboxClient.isAvailable()) {
      loadState.value = 'error';
      loadError.value = options.message('inbox.settings.loadFailed');
      return;
    }
    const generation = ++requestGeneration;
    loadState.value = 'loading';
    loadError.value = '';
    saveError.value = '';
    try {
      const page = await inboxClient.list({ project_id: projectId, limit: 1 });
      if (!isCurrent(generation, projectId)) return;
      settings.value = page.settings;
      loadState.value = 'ready';
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox] 读取项目来件设置失败', { projectId, error });
      loadState.value = 'error';
      loadError.value = options.message('inbox.settings.loadFailed');
    }
  }

  async function update(patch: {
    readonly muted?: boolean;
    readonly conversation_id?: string | null;
  }): Promise<boolean> {
    const projectId = options.projectId.value?.trim() ?? '';
    if (!projectId || saving.value || !inboxClient.isAvailable()) return false;
    const generation = requestGeneration;
    saving.value = true;
    saveError.value = '';
    try {
      const updated = await inboxClient.configure({ project_id: projectId, ...patch });
      if (!isCurrent(generation, projectId)) return false;
      settings.value = updated;
      return true;
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return false;
      console.warn('[inbox] 保存项目来件设置失败', { projectId, patch, error });
      saveError.value = options.message('inbox.settings.saveFailed', { reason: errorToString(error) });
      return false;
    } finally {
      if (generation === requestGeneration) {
        saving.value = false;
      }
    }
  }

  watch(
    [options.visible, options.projectId],
    ([visible, projectId]) => {
      if (!visible || !projectId) {
        reset();
        return;
      }
      void load();
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    requestGeneration += 1;
  });

  return {
    settings,
    loadState,
    loadError,
    saving,
    saveError,
    reload: load,
    setMuted: (muted: boolean) => update({ muted }),
    setDeliveryConversation: (conversationId: string | null) => update({ conversation_id: conversationId }),
  };
}
