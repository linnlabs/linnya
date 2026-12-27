import { computed, ref, watch, type Ref } from 'vue';
import { inboxClient } from '../adapters/inboxClient';
import type { InboxOverviewProject } from '../definitions/inbox';
import { useInboxStore } from '../store/inboxStore';

// 项目活跃顺序、进度或名称改变不会影响收件范围。删除和恢复项目则不一定有收件事件。
export function useInboxOverviewChanges(projects: Readonly<Ref<readonly InboxOverviewProject[]>>) {
  const store = useInboxStore();
  const membership = computed(() => JSON.stringify(projects.value.map(project => project.project_id).sort()));
  return [membership, () => store.changeSeqByProject] as const;
}

export function useInboxPendingTotal(projects: Readonly<Ref<readonly InboxOverviewProject[]>>) {
  const total = ref<number>();
  watch(useInboxOverviewChanges(projects), async (_, __, cleanup) => {
    if (!inboxClient.isAvailable()) return;
    let current = true;
    cleanup(() => { current = false; });
    try {
      const count = await inboxClient.pendingTotal();
      if (current) total.value = count;
    } catch (error) {
      if (!current) return;
      total.value = undefined;
      console.warn('[inbox] 无法读取总览待处理数', error);
    }
  }, { immediate: true });
  return total;
}
