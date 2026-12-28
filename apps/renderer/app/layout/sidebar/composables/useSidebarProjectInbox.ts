import { computed, watch, type ComputedRef } from 'vue';
import type { NavigationScope } from '@/app/navigation';
import {
  refreshProjectInboxCount,
  useInboxModalStore,
  useInboxStore,
} from '@/domains/inbox';

/**
 * 项目侧栏「收件箱」入口状态：
 * 严格按当前项目读取未处理数角标与弹层打开态，切入项目时静默刷新该项目数量。
 */
export function useSidebarProjectInbox(currentScope: ComputedRef<NavigationScope>) {
  const inboxStore = useInboxStore();
  const inboxModalStore = useInboxModalStore();

  const currentProjectId = computed(() => (
    currentScope.value.kind === 'project' ? currentScope.value.projectId : null
  ));

  const pendingCount = computed(() => (
    currentProjectId.value ? inboxStore.pendingCountOf(currentProjectId.value) : 0
  ));

  const selected = computed(() => (
    Boolean(currentProjectId.value)
    && inboxModalStore.visible
    && inboxModalStore.projectId === currentProjectId.value
  ));

  function openInbox(): void {
    const projectId = currentProjectId.value;
    if (!projectId) return;
    inboxModalStore.open({ projectId });
  }

  watch(
    currentProjectId,
    projectId => {
      if (projectId) {
        void refreshProjectInboxCount(projectId);
      }
    },
    { immediate: true },
  );

  return {
    pendingCount,
    selected,
    openInbox,
  };
}
