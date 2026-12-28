import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { InboxOverviewItem } from '@app/schemas/inbox';
import { inboxClient } from '../adapters/inboxClient';
import { INBOX_DEFAULT_PAGE_LIMIT, type InboxOverviewProject, type InboxStatusFilter } from '../definitions/inbox';
import type { InboxMessageResolver } from '../definitions/inboxMessages';
import { useInboxModalStore } from '../store/inboxModalStore';
import { useInboxOverviewChanges } from './useInboxPendingTotal';

export function useInboxOverview(projects: Readonly<Ref<readonly InboxOverviewProject[]>>, message: InboxMessageResolver) {
  const modal = useInboxModalStore();
  const status = ref<InboxStatusFilter>('pending');
  const project = ref<string | null>(null);
  const names = computed(() => new Map(projects.value.map(item => [item.project_id, item.name])));
  const items = shallowRef<readonly InboxOverviewItem[]>([]);
  const next = ref<string | null>(null);
  const loading = ref(false);
  const failed = ref(false);
  const actionError = ref('');
  const saving = ref(new Set<string>());
  let revision = 0;
  onScopeDispose(() => { revision++; });

  async function load(append = false) {
    const current = ++revision;
    loading.value = true;
    failed.value = false;
    const filter = { project_id: project.value ?? undefined, status: status.value };
    const result = append ? [...items.value] : [];
    let cursor = append ? next.value : null;
    // 详情标读和后台收件也会触发刷新。重新取到用户已展开的深度，不能把多页压回第一页。
    const target = append ? result.length + INBOX_DEFAULT_PAGE_LIMIT : Math.max(items.value.length, INBOX_DEFAULT_PAGE_LIMIT);
    try {
      do {
        const page = await inboxClient.overview({
          ...filter, cursor: cursor ?? undefined, limit: Math.min(100, target - result.length),
        });
        if (current !== revision) return;
        result.push(...page.items);
        cursor = page.next_cursor;
      } while (cursor && result.length < target);
      items.value = result;
      next.value = cursor;
    } catch (error) {
      if (current !== revision) return;
      failed.value = true;
      console.warn('[inbox] 无法读取总览列表', { filter, error });
    } finally {
      if (current === revision) loading.value = false;
    }
  }

  watch([status, project], () => {
    items.value = [];
    next.value = null;
    actionError.value = '';
    void load();
  }, { immediate: true });

  watch(useInboxOverviewChanges(projects), () => {
    if (project.value && !names.value.has(project.value)) project.value = null;
    else void load();
  });

  function open(item: InboxOverviewItem) {
    modal.open({ projectId: item.project_id, itemId: item.id });
  }

  async function toggle(item: InboxOverviewItem) {
    saving.value.add(item.id);
    actionError.value = '';
    try {
      // 处理只写项目原件。更新事件同时让总览、项目角标和已打开的详情失效。
      await inboxClient.update({
        project_id: item.project_id, item_id: item.id, action: item.handled_at === null ? 'handle' : 'reopen',
      });
    } catch (error) {
      actionError.value = message('inbox.action.failed', { reason: errorToString(error) });
    } finally {
      saving.value.delete(item.id);
    }
  }

  return { status, project, names, items, next, loading, failed, actionError, saving, load, open, toggle };
}
