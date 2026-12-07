import { useHistoryTime, useLocalization } from '@app/localization';
import { baseText } from '../localization/messages';
import { computed, ref, shallowRef, watch } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import {
  managementChannel,
  managementPage,
  type ManagementPage,
} from '../../../shared/features/projectManagement/messages';
import { observeProject } from './contribution';
import {
  filterCounts,
  isManagementFilter,
  matchesFilter,
  type ManagementFilter,
} from './managementPresentation';
export function useProjectManagement(props: { projectId: string; host: ProjectOverviewPageHost }) {
  const { t } = useLocalization();
  const { historyTime, historyDateTime, scheduledDate } = useHistoryTime();
  const page = shallowRef<ManagementPage>(),
    error = ref(''),
    filter = ref<ManagementFilter>('waiting');
  watch(
    () => props.projectId,
    (projectId, _, clean) => {
      page.value = undefined;
      error.value = '';
      filter.value = 'waiting';
      let live = true,
        loading = false,
        dirty = false;
      async function refresh() {
        dirty = true;
        if (loading) return;
        loading = true;
        try {
          while (live && dirty) {
            dirty = false;
            const response = await props.host.invoke<unknown>(managementChannel, {
              op: 'read',
              projectId,
            });
            if (!live) return;
            if (!response.success) throw new Error(response.error);
            page.value = managementPage.parse(response.data);
            error.value = '';
          }
        } catch (e) {
          if (live) error.value = errorToString(e);
        } finally {
          loading = false;
        }
      }
      const stop = observeProject(projectId, refresh);
      void refresh();
      clean(() => {
        live = false;
        stop();
      });
    },
    { immediate: true }
  );
  const tasks = computed(() => {
    const dates = new Map<string, string>();
    return (
      page.value?.tasks
        .filter(task => matchesFilter(task, filter.value))
        .map(task => {
          const due = task.due;
          // 截止列是日历日期，用本地零点解析，避免西时区把同一日期显示成前一天。
          if (due && !dates.has(due)) dates.set(due, scheduledDate(`${due}T00:00:00`));
          return {
            ...task,
            assignee:
              task.assignee && typeof task.assignee === 'object'
                ? t(baseText(task.assignee.label))
                : task.assignee,
            due: due ? dates.get(due) : null,
          };
        }) ?? []
    );
  });
  const counts = computed(() => filterCounts(page.value?.tasks ?? []));
  // 分段标签只回传字符串，按已知筛选项收窄后再写入。
  function setFilter(value: string) {
    if (isManagementFilter(value)) filter.value = value;
  }
  async function open(id: string, name: string, rowId?: string) {
    try {
      await getWorkspaceNavigationPort().openDocumentTarget({
        type: 'base',
        projectId: props.projectId,
        documentId: id,
        displayName: name,
        parameters: rowId ? { rowId } : undefined,
      });
    } catch (e) {
      error.value = errorToString(e);
    }
  }
  return { page, error, filter, setFilter, counts, tasks, open, historyTime, historyDateTime };
}
