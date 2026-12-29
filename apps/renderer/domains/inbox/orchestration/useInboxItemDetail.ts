import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { InboxItem } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import type { InboxSettings } from '../definitions/inbox';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import { useInboxStore } from '../store/inboxStore';

export interface UseInboxItemDetailOptions {
  readonly projectId: Readonly<Ref<string | null>>;
  readonly itemId: Readonly<Ref<string | null>>;
  /** 项目是否在当前可见项目列表中；为 false 时视为已删除或无权查看，避免跨项目误读同名记录。 */
  readonly projectVisible: Readonly<Ref<boolean>>;
  readonly message: InboxMessageResolver;
  /** 标为已处理、重开、送达等写入成功后回调，通知外层同步状态。 */
  readonly onMutated?: (action: 'read' | 'handle' | 'reopen' | 'deliver', item: InboxItem) => void;
}

export type InboxDetailLoadState = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export interface InboxDetailMutationOutcome {
  readonly ok: boolean;
  readonly error?: string;
}

/**
 * 单条来件的详情读取与操作控制器。
 * 按 `(projectId, itemId)` 直接读取原件，不依赖当前分页或筛选；
 * 仅在内容成功展示后自动上报已读，任何迟到响应均按当前定位代次与 `(projectId, itemId)` 校验后丢弃。
 */
export function useInboxItemDetail(options: UseInboxItemDetailOptions) {
  const store = useInboxStore();
  const item = shallowRef<InboxItem | null>(null);
  const settings = ref<InboxSettings>({ muted: false, conversation_id: null });
  const loadState = ref<InboxDetailLoadState>('idle');
  const loadError = ref('');
  const actionError = ref('');
  const mutating = ref(false);

  let session = 0;
  let requestGeneration = 0;
  const readInFlightKeys = new Set<string>();

  function isCurrent(generation: number, projectId: string, itemId: string): boolean {
    return generation === requestGeneration
      && options.projectId.value === projectId
      && options.itemId.value === itemId;
  }

  function reset(): void {
    session += 1;
    requestGeneration += 1;
    readInFlightKeys.clear();
    item.value = null;
    settings.value = { muted: false, conversation_id: null };
    loadState.value = 'idle';
    loadError.value = '';
    actionError.value = '';
    mutating.value = false;
  }

  async function markRead(targetProjectId: string, targetItemId: string): Promise<void> {
    const currentItem = item.value;
    if (!currentItem || currentItem.project_id !== targetProjectId || currentItem.id !== targetItemId) return;
    if (currentItem.read_at !== null) return;
    const inflightKey = `${targetProjectId}:${targetItemId}`;
    if (readInFlightKeys.has(inflightKey)) return;

    const generation = requestGeneration;
    readInFlightKeys.add(inflightKey);
    try {
      const updated = await inboxClient.update({
        project_id: targetProjectId,
        item_id: targetItemId,
        action: 'read',
      });
      if (!isCurrent(generation, targetProjectId, targetItemId)) return;
      item.value = updated;
      options.onMutated?.('read', updated);
    } catch (error: unknown) {
      if (!isCurrent(generation, targetProjectId, targetItemId)) return;
      console.warn('[inbox] 标记来件已读失败', { projectId: targetProjectId, itemId: targetItemId, error });
      actionError.value = options.message('inbox.action.failed', { reason: errorToString(error) });
    } finally {
      readInFlightKeys.delete(inflightKey);
    }
  }

  async function load(silent = false): Promise<void> {
    const projectId = options.projectId.value?.trim() ?? '';
    const itemId = options.itemId.value?.trim() ?? '';
    if (!projectId || !itemId) {
      reset();
      return;
    }
    if (!options.projectVisible.value) {
      requestGeneration += 1;
      item.value = null;
      loadState.value = 'missing';
      loadError.value = '';
      actionError.value = '';
      return;
    }
    if (!inboxClient.isAvailable()) {
      requestGeneration += 1;
      item.value = null;
      loadState.value = 'error';
      loadError.value = options.message('inbox.detail.loadFailed');
      return;
    }

    const generation = ++requestGeneration;
    if (!silent) {
      loadState.value = 'loading';
      loadError.value = '';
      actionError.value = '';
    }
    try {
      // 不带 status 筛选，已处理原件和不在第一页的原件均可直接按编号读取。
      const page = await inboxClient.list({ project_id: projectId, item_id: itemId });
      if (!isCurrent(generation, projectId, itemId)) return;
      settings.value = page.settings;
      const found = page.items.find(entry => entry.id === itemId && entry.project_id === projectId) ?? null;
      if (!found) {
        item.value = null;
        loadState.value = 'missing';
        return;
      }
      item.value = found;
      loadState.value = 'ready';
      // 只有详情成功加载并展示后才自动标为已读；加载失败不会触发已读写入。
      if (found.read_at === null) {
        void markRead(projectId, itemId);
      }
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId, itemId)) return;
      console.warn('[inbox] 读取来件详情失败', { projectId, itemId, error });
      if (!silent || loadState.value !== 'ready') {
        item.value = null;
        loadState.value = 'error';
        loadError.value = options.message('inbox.detail.loadFailed');
      }
    }
  }

  async function runStatusAction(action: 'handle' | 'reopen'): Promise<InboxDetailMutationOutcome> {
    const current = item.value;
    if (!current || mutating.value) return { ok: false };
    const { project_id: projectId, id: itemId } = current;
    const currentSession = session;
    const generation = requestGeneration;
    mutating.value = true;
    actionError.value = '';
    try {
      const updated = await inboxClient.update({
        project_id: projectId,
        item_id: itemId,
        action,
      });
      if (currentSession !== session) return { ok: false };
      if (isCurrent(generation, projectId, itemId)) {
        item.value = updated;
      }
      options.onMutated?.(action, updated);
      return { ok: true };
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId, itemId)) return { ok: false };
      const reason = errorToString(error);
      console.warn('[inbox] 更新来件处理状态失败', { projectId, itemId, action, error });
      actionError.value = options.message('inbox.action.failed', { reason });
      return { ok: false, error: reason };
    } finally {
      if (currentSession === session) {
        mutating.value = false;
      }
    }
  }

  async function deliver(conversationId: string): Promise<InboxDetailMutationOutcome> {
    const current = item.value;
    const trimmedConversationId = conversationId.trim();
    if (!current || !trimmedConversationId || mutating.value) return { ok: false };
    const { project_id: projectId, id: itemId } = current;
    const currentSession = session;
    const generation = requestGeneration;
    mutating.value = true;
    actionError.value = '';
    try {
      const updated = await inboxClient.update({
        project_id: projectId,
        item_id: itemId,
        action: 'deliver',
        conversation_id: trimmedConversationId,
      });
      if (currentSession !== session) return { ok: false };
      if (isCurrent(generation, projectId, itemId)) {
        item.value = updated;
      }
      options.onMutated?.('deliver', updated);
      return { ok: true };
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId, itemId)) return { ok: false };
      const reason = errorToString(error);
      console.warn('[inbox] 排入对话引用失败', { projectId, itemId, conversationId: trimmedConversationId, error });
      return { ok: false, error: options.message('inbox.deliver.failed', { reason }) };
    } finally {
      if (currentSession === session) {
        mutating.value = false;
      }
    }
  }

  // 目标切换或项目可见性变化时重置会话并重新按编号读取；同项收到后端变更时静默同步最新状态。
  watch(
    [options.projectId, options.itemId, options.projectVisible, () => store.changeSeqOf(options.projectId.value)],
    ([projectId, itemId, projectVisible], [prevProjectId, prevItemId, prevVisible]) => {
      if (projectId !== prevProjectId || itemId !== prevItemId || projectVisible !== prevVisible) {
        reset();
        void load(false);
        return;
      }
      if (loadState.value === 'ready' || loadState.value === 'missing') {
        void load(true);
      }
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    session += 1;
    requestGeneration += 1;
    readInFlightKeys.clear();
  });

  return {
    item,
    settings,
    loadState,
    loadError,
    actionError,
    mutating,
    reload: () => load(false),
    markRead: () => {
      if (!item.value) return Promise.resolve();
      return markRead(item.value.project_id, item.value.id);
    },
    handleItem: () => runStatusAction('handle'),
    reopenItem: () => runStatusAction('reopen'),
    deliverItem: deliver,
  };
}
