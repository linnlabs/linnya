import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import type { InboxOverviewItem } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import { INBOX_DEFAULT_PAGE_LIMIT, type InboxOverviewProject, type InboxStatusFilter } from '../definitions/inbox';
import { mergeInboxOverviewItems } from '../functions/inboxPresentation';
import { useInboxStore } from '../store/inboxStore';

export interface UseInboxOverviewFeedOptions {
  readonly projects: Readonly<Ref<readonly InboxOverviewProject[]>>;
  readonly projectId: Readonly<Ref<string | null>>;
  readonly status: Readonly<Ref<InboxStatusFilter>>;
  readonly order: Readonly<Ref<'newest' | 'oldest'>>;
  readonly enabled: Readonly<Ref<boolean>>;
}

/**
 * 总览「等你处理」中来件条目的分页读取控制器。
 * 使用既有 `inboxClient.overview({ project_id?, status?, limit, cursor? })`，将 cursor 视为不透明令牌；
 * 重读时保留用户已展开的页深度，项目删除或变更推送到达时按当前代次安全更新。
 */
export function useInboxOverviewFeed(options: UseInboxOverviewFeedOptions) {
  const store = useInboxStore();
  const available = computed(() => inboxClient.isAvailable());
  const items = shallowRef<readonly InboxOverviewItem[]>([]);
  const nextCursor = ref<string | null>(null);
  const loading = ref(false);
  const loadingMore = ref(false);
  const failed = ref(false);

  const projectMembership = computed(() => (
    JSON.stringify(options.projects.value.map(project => project.project_id).sort())
  ));

  let revision = 0;
  onScopeDispose(() => {
    revision += 1;
  });

  async function load(append = false): Promise<void> {
    if (!options.enabled.value || !inboxClient.isAvailable()) {
      loading.value = false;
      loadingMore.value = false;
      failed.value = false;
      return;
    }
    if (append && (!nextCursor.value || loadingMore.value || loading.value)) return;

    const current = ++revision;
    if (append) {
      loadingMore.value = true;
    } else {
      loading.value = true;
    }
    failed.value = false;

    const filter = {
      project_id: options.projectId.value ?? undefined,
      status: options.status.value,
      order: options.order.value,
    };
    const existing = append ? items.value : [];
    const preserveCount = !append ? items.value.length : 0;
    let cursor = append ? nextCursor.value : null;

    try {
      let merged: readonly InboxOverviewItem[] = existing;
      do {
        // 不足一页时仍请求完整一页，否则每到一封新来件就会把原列表末项挤到下一页。
        const requestLimit = Math.min(100, Math.max(INBOX_DEFAULT_PAGE_LIMIT, preserveCount - merged.length));
        const page = await inboxClient.overview({
          ...filter,
          cursor: cursor ?? undefined,
          limit: requestLimit,
        });
        if (current !== revision) return;
        const previousLength = merged.length;
        const previousCursor = cursor;
        merged = mergeInboxOverviewItems(merged, page.items);
        cursor = page.next_cursor;
        // 初次读取或加载更多只拉一页；刷新保留深度时若本页无新增或游标未前进则立即停止，防止死循环。
        if (append || preserveCount <= 0) break;
        if (page.items.length === 0 || merged.length <= previousLength || cursor === previousCursor) {
          break;
        }
      } while (cursor && merged.length < preserveCount);

      items.value = merged;
      nextCursor.value = cursor;
    } catch (error: unknown) {
      if (current !== revision) return;
      failed.value = true;
      console.warn('[inbox] 无法读取总览来件列表', { filter, append, error });
    } finally {
      if (current === revision) {
        loading.value = false;
        loadingMore.value = false;
      }
    }
  }

  // 合并监听筛选条件、开关、项目集合与后端变更序号，避免首次 summary 就绪时 enabled 与项目列表同时变化导致双发请求。
  watch(
    [options.projectId, options.status, options.enabled, options.order, projectMembership, () => store.changeSeqByProject],
    ([projectId, status, enabled, order], previous) => {
      const prevProjectId = previous?.[0];
      const prevStatus = previous?.[1];
      const prevEnabled = previous?.[2];
      const filterChanged = !previous || projectId !== prevProjectId || status !== prevStatus || enabled !== prevEnabled || order !== previous[3];
      if (filterChanged) {
        revision += 1;
        items.value = [];
        nextCursor.value = null;
        failed.value = false;
        loading.value = false;
        loadingMore.value = false;
        if (enabled) void load(false);
        return;
      }
      if (!enabled || !inboxClient.isAvailable()) return;
      void load(false);
    },
    { immediate: true },
  );

  function retry(): void {
    void load(false);
  }

  function loadMore(): void {
    void load(true);
  }

  return {
    available,
    items,
    nextCursor,
    hasMore: computed(() => nextCursor.value !== null),
    loading,
    loadingMore,
    failed,
    loadMore,
    retry,
    reload: () => load(false),
  };
}
