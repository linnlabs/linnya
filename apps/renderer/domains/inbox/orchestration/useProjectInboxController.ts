import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { InboxItem, InboxPage } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import {
  INBOX_DEFAULT_PAGE_LIMIT,
  type InboxSettings,
  type InboxStatusFilter,
} from '../definitions/inbox';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import {
  applyUpdatedInboxCounts,
  applyUpdatedInboxItem,
  mergeInboxPageItems,
  pickSelectedInboxItemId,
} from '../functions/inboxPresentation';
import { useInboxStore } from '../store/inboxStore';

export interface ProjectInboxControllerOptions {
  readonly visible: Readonly<Ref<boolean>>;
  readonly projectId: Readonly<Ref<string | null>>;
  readonly targetItemId: Readonly<Ref<string | null>>;
  readonly openSeq: Readonly<Ref<number>>;
  readonly message: InboxMessageResolver;
  readonly onTargetConsumed?: () => void;
}

export interface InboxMutationOutcome {
  readonly ok: boolean;
  readonly error?: string;
}

/**
 * 项目收件箱弹层的状态与流程控制器。
 * 所有请求均绑定当前代次与 projectId，切换项目或标签页时立即作废在途请求，确保严格项目隔离。
 */
export function useProjectInboxController(options: ProjectInboxControllerOptions) {
  const store = useInboxStore();

  const statusFilter = ref<InboxStatusFilter>('pending');
  const items = shallowRef<readonly InboxItem[]>([]);
  const pinnedItem = shallowRef<InboxItem | null>(null);
  const selectedItemId = ref<string | null>(null);
  const nextCursor = ref<string | null>(null);
  const settings = ref<InboxSettings>({ muted: false, conversation_id: null });
  const pendingCount = ref(0);
  const unreadCount = ref(0);

  const loadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const loadError = ref('');
  const loadMoreError = ref('');
  const actionError = ref('');
  const settingsError = ref('');
  const targetMissing = ref(false);
  const loadingMore = ref(false);
  const savingSettings = ref(false);
  const mutatingItemId = ref<string | null>(null);

  // 写入可能先触发 onChanged 再返回结果。翻页或刷新只使旧列表失效，不能废弃写入的收尾。
  let session = 0;
  let requestGeneration = 0;
  const readInFlightIds = new Set<string>();

  const selectedItem = computed<InboxItem | null>(() => {
    const id = selectedItemId.value;
    if (id === null) return null;
    const fromList = items.value.find(item => item.id === id);
    if (fromList) return fromList;
    if (pinnedItem.value?.id === id) return pinnedItem.value;
    return null;
  });

  function isCurrent(generation: number, projectId: string): boolean {
    return generation === requestGeneration
      && options.visible.value
      && options.projectId.value === projectId;
  }

  function applyPageMeta(projectId: string, page: InboxPage): void {
    pendingCount.value = page.pending_count;
    unreadCount.value = page.unread_count;
    settings.value = page.settings;
    store.applyProjectCounts(projectId, {
      pendingCount: page.pending_count,
      unreadCount: page.unread_count,
    });
  }

  function resetSession(): void {
    session += 1;
    requestGeneration += 1;
    readInFlightIds.clear();
    items.value = [];
    pinnedItem.value = null;
    selectedItemId.value = null;
    nextCursor.value = null;
    settings.value = { muted: false, conversation_id: null };
    pendingCount.value = 0;
    unreadCount.value = 0;
    loadState.value = 'idle';
    loadError.value = '';
    loadMoreError.value = '';
    actionError.value = '';
    settingsError.value = '';
    targetMissing.value = false;
    loadingMore.value = false;
    savingSettings.value = false;
    mutatingItemId.value = null;
  }

  async function readTarget(projectId: string, itemId: string): Promise<InboxItem | null> {
    // 不带筛选，已处理的原件也能从总览或系统通知打开。
    const page = await inboxClient.list({ project_id: projectId, item_id: itemId });
    return page.items.find(item => item.id === itemId) ?? null;
  }

  function reload(preserveLoadedLimit = false): Promise<void> {
    return loadPage(preserveLoadedLimit, options.targetItemId.value);
  }

  async function loadPage(preserveLoadedLimit: boolean, targetId: string | null): Promise<void> {
    const projectId = options.projectId.value;
    if (!projectId) return;
    const generation = ++requestGeneration;
    let filter = statusFilter.value;
    actionError.value = '';
    loadingMore.value = false;
    if (!preserveLoadedLimit) {
      loadState.value = 'loading';
      loadError.value = '';
    }
    loadMoreError.value = '';
    const limit = preserveLoadedLimit
      ? Math.max(INBOX_DEFAULT_PAGE_LIMIT, items.value.length)
      : INBOX_DEFAULT_PAGE_LIMIT;
    try {
      // 等原件和列表都就绪再消费跳转请求。失败后重试、加载途中收到通知时仍按同一编号定位。
      const target = targetId ? await readTarget(projectId, targetId) : null;
      if (!isCurrent(generation, projectId)) return;
      if (target) filter = target.handled_at === null ? 'pending' : 'handled';

      // 已加载的页可能超过单次请求上限，按相同页大小顺着游标刷新。
      const loaded: InboxItem[] = [];
      let cursor: string | null = null;
      let page: InboxPage;
      do {
        page = await inboxClient.list({
          project_id: projectId, status: filter,
          ...(cursor && { cursor }), limit: Math.min(limit - loaded.length, 100),
        });
        if (!isCurrent(generation, projectId)) return;
        loaded.push(...page.items);
        cursor = page.next_cursor;
      } while (preserveLoadedLimit && cursor && loaded.length < limit);
      // 写入的变更通知可能先于回执到达。列表之外的原件也要随这一代刷新，不拿旧回执覆盖计数。
      const pinnedId = target?.id ?? pinnedItem.value?.id;
      let pinned: InboxItem | null = null;
      if (pinnedId && !loaded.some(item => item.id === pinnedId)) {
        pinned = target ?? await readTarget(projectId, pinnedId);
        if (!isCurrent(generation, projectId)) return;
      }
      applyPageMeta(projectId, page);
      statusFilter.value = filter;
      items.value = loaded;
      nextCursor.value = cursor;
      pinnedItem.value = pinned;
      if (targetId) {
        targetMissing.value = !target;
        options.onTargetConsumed?.();
      }
      selectedItemId.value = pickSelectedInboxItemId(
        loaded,
        target?.id ?? selectedItemId.value,
        pinnedItem.value?.id ?? null,
      );
      loadState.value = 'ready';
      if (target?.read_at === null) void markRead(target.id);
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox] 读取收件箱列表失败', { projectId, filter, error });
      if (!preserveLoadedLimit || loadState.value !== 'ready') {
        loadState.value = 'error';
        loadError.value = options.message('inbox.list.loadFailed');
      }
    }
  }

  function setStatusFilter(next: InboxStatusFilter): void {
    const projectId = options.projectId.value;
    if (!projectId || next === statusFilter.value) return;
    statusFilter.value = next;
    pinnedItem.value = null;
    selectedItemId.value = null;
    targetMissing.value = false;
    if (options.targetItemId.value) options.onTargetConsumed?.();
    void loadPage(false, null);
  }

  async function loadMore(): Promise<void> {
    const projectId = options.projectId.value;
    const cursor = nextCursor.value;
    if (!projectId || !cursor || loadingMore.value) return;
    const generation = requestGeneration;
    loadingMore.value = true;
    loadMoreError.value = '';
    try {
      const page = await inboxClient.list({
        project_id: projectId,
        status: statusFilter.value,
        cursor,
        limit: INBOX_DEFAULT_PAGE_LIMIT,
      });
      if (!isCurrent(generation, projectId)) return;
      applyPageMeta(projectId, page);
      items.value = mergeInboxPageItems(items.value, page.items);
      nextCursor.value = page.next_cursor;
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox] 加载更多收件箱条目失败', { projectId, error });
      loadMoreError.value = options.message('inbox.list.loadMoreFailed', { reason: errorToString(error) });
    } finally {
      if (generation === requestGeneration) {
        loadingMore.value = false;
      }
    }
  }

  function findItemById(itemId: string): InboxItem | null {
    return items.value.find(item => item.id === itemId)
      ?? (pinnedItem.value?.id === itemId ? pinnedItem.value : null);
  }

  function commitUpdatedItem(projectId: string, previous: InboxItem | null, updated: InboxItem): void {
    const nextCounts = applyUpdatedInboxCounts(
      { pendingCount: pendingCount.value, unreadCount: unreadCount.value },
      previous,
      updated,
    );
    pendingCount.value = nextCounts.pendingCount;
    unreadCount.value = nextCounts.unreadCount;
    store.applyProjectCounts(projectId, nextCounts);

    items.value = applyUpdatedInboxItem(items.value, updated, statusFilter.value);
    if (pinnedItem.value?.id === updated.id) {
      pinnedItem.value = updated;
    }
    selectedItemId.value = pickSelectedInboxItemId(
      items.value,
      selectedItemId.value,
      pinnedItem.value?.id ?? null,
    );
  }

  async function markRead(itemId: string): Promise<void> {
    const projectId = options.projectId.value;
    if (!projectId) return;
    const existing = findItemById(itemId);
    if (!existing || existing.read_at !== null || readInFlightIds.has(itemId)) return;

    const generation = requestGeneration;
    readInFlightIds.add(itemId);
    try {
      const updated = await inboxClient.update({
        project_id: projectId,
        item_id: itemId,
        action: 'read',
      });
      if (!isCurrent(generation, projectId)) return;
      commitUpdatedItem(projectId, existing, updated);
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return;
      console.warn('[inbox] 标记收件箱已读失败', { projectId, itemId, error });
      actionError.value = options.message('inbox.action.failed', { reason: errorToString(error) });
    } finally {
      readInFlightIds.delete(itemId);
    }
  }

  function selectItem(item: InboxItem): void {
    selectedItemId.value = item.id;
    actionError.value = '';
    if (item.read_at === null) {
      void markRead(item.id);
    }
  }

  async function runItemStatusAction(
    itemId: string,
    action: 'handle' | 'reopen',
  ): Promise<InboxMutationOutcome> {
    const projectId = options.projectId.value;
    if (!projectId || mutatingItemId.value !== null) return { ok: false };
    const existing = findItemById(itemId);
    const currentSession = session;
    const generation = requestGeneration;
    mutatingItemId.value = itemId;
    actionError.value = '';
    try {
      const updated = await inboxClient.update({
        project_id: projectId,
        item_id: itemId,
        action,
      });
      if (currentSession !== session) return { ok: false };
      if (isCurrent(generation, projectId)) commitUpdatedItem(projectId, existing, updated);
      return { ok: true };
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return { ok: false };
      const reason = errorToString(error);
      console.warn('[inbox] 更新收件箱处理状态失败', { projectId, itemId, action, error });
      actionError.value = options.message('inbox.action.failed', { reason });
      return { ok: false, error: reason };
    } finally {
      if (currentSession === session) {
        mutatingItemId.value = null;
      }
    }
  }

  async function deliverItem(itemId: string, conversationId: string): Promise<InboxMutationOutcome> {
    const projectId = options.projectId.value;
    const trimmedConversationId = conversationId.trim();
    if (!projectId || !trimmedConversationId || mutatingItemId.value !== null) return { ok: false };
    const existing = findItemById(itemId);
    const currentSession = session;
    const generation = requestGeneration;
    mutatingItemId.value = itemId;
    actionError.value = '';
    try {
      const updated = await inboxClient.update({
        project_id: projectId,
        item_id: itemId,
        action: 'deliver',
        conversation_id: trimmedConversationId,
      });
      if (currentSession !== session) return { ok: false };
      if (isCurrent(generation, projectId)) commitUpdatedItem(projectId, existing, updated);
      return { ok: true };
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return { ok: false };
      const reason = errorToString(error);
      console.warn('[inbox] 添加来件引用失败', { projectId, itemId, conversationId: trimmedConversationId, error });
      return { ok: false, error: options.message('inbox.deliver.failed', { reason }) };
    } finally {
      if (currentSession === session) {
        mutatingItemId.value = null;
      }
    }
  }

  async function updateSettings(patch: {
    readonly muted?: boolean;
    readonly conversation_id?: string | null;
  }): Promise<InboxMutationOutcome> {
    const projectId = options.projectId.value;
    if (!projectId || savingSettings.value) return { ok: false };
    const currentSession = session;
    const generation = requestGeneration;
    savingSettings.value = true;
    settingsError.value = '';
    try {
      const updated = await inboxClient.configure({
        project_id: projectId,
        ...patch,
      });
      if (currentSession !== session) return { ok: false };
      if (isCurrent(generation, projectId)) settings.value = updated;
      return { ok: true };
    } catch (error: unknown) {
      if (!isCurrent(generation, projectId)) return { ok: false };
      const reason = errorToString(error);
      console.warn('[inbox] 更新项目收件箱配置失败', { projectId, patch, error });
      settingsError.value = options.message('inbox.settings.saveFailed', { reason });
      return { ok: false, error: reason };
    } finally {
      if (currentSession === session) {
        savingSettings.value = false;
      }
    }
  }

  // 打开时项目可能已有变更记录。把会话身份和变更序号一起观察，避免第二次刷新取消按编号定位。
  watch(
    [options.visible, options.projectId, options.openSeq, () => store.changeSeqOf(options.projectId.value)],
    ([visible, projectId, openSeq], [wasVisible, previousProject, previousOpen]) => {
      if (!visible || !projectId) {
        resetSession();
      } else if (!wasVisible || projectId !== previousProject || openSeq !== previousOpen) {
        resetSession();
        statusFilter.value = 'pending';
        void reload();
      } else {
        void reload(true);
      }
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    session += 1;
    requestGeneration += 1;
    readInFlightIds.clear();
  });

  return {
    statusFilter,
    items,
    pinnedItem,
    selectedItemId,
    selectedItem,
    nextCursor,
    settings,
    pendingCount,
    unreadCount,
    loadState,
    loadError,
    loadMoreError,
    actionError,
    settingsError,
    targetMissing,
    loadingMore,
    savingSettings,
    mutatingItemId,
    setStatusFilter,
    reload,
    loadMore,
    selectItem,
    markRead,
    handleItem: (itemId: string) => runItemStatusAction(itemId, 'handle'),
    reopenItem: (itemId: string) => runItemStatusAction(itemId, 'reopen'),
    deliverItem,
    setMuted: (muted: boolean) => updateSettings({ muted }),
    setDeliveryConversation: (conversationId: string | null) => updateSettings({ conversation_id: conversationId }),
  };
}
