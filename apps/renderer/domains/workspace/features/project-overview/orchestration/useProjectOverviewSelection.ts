import { ref, watch, type Ref } from 'vue';
import type { ProjectOverviewExtensionTab, ProjectOverviewPage } from '../definitions/projectConversations';

const lastPageByProject = new Map<string, ProjectOverviewPage>();

export function useProjectOverviewSelection(projectId: Ref<string>, extensions: Readonly<Ref<readonly ProjectOverviewExtensionTab[]>>) {
  const page = ref<ProjectOverviewPage>('files');
  const conversationsMounted = ref(false);
  function setPage(id: ProjectOverviewPage) {
    page.value = id;
    lastPageByProject.set(projectId.value, id);
    if (id === 'conversations') conversationsMounted.value = true;
  }
  // 返回已停用页所在的项目时也要复核登记，避免恢复一个没有正文的页签。
  watch([projectId, extensions], () => {
    const saved = lastPageByProject.get(projectId.value) ?? 'files';
    setPage(saved === 'conversations' || extensions.value.some(tab => tab.id === saved) ? saved : 'files');
  }, { immediate: true });
  return { page, setPage, conversationsMounted };
}
