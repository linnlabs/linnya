import { useHistoryTime, useLocalization } from '@app/localization';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import { toRef } from 'vue';
import { observeProject } from './contribution';
import { useProjectManagementState } from './useProjectManagementState';

export { useProjectManagementState } from './useProjectManagementState';
export type {
  ProjectManagementStateOptions,
  ProjectManagementStateResult,
} from './useProjectManagementState';

export function useProjectManagement(props: { projectId: string; host: ProjectOverviewPageHost }) {
  const { t } = useLocalization();
  const { historyTime, historyDateTime, scheduledDate } = useHistoryTime();

  const state = useProjectManagementState({
    projectId: toRef(props, 'projectId'),
    host: toRef(props, 'host'),
    resolveText: text => t(text),
    formatScheduledDate: iso => scheduledDate(iso),
    observeProject,
    openDocument: async (id, name, rowId) => {
      await getWorkspaceNavigationPort().openDocumentTarget({
        type: 'base',
        projectId: props.projectId,
        documentId: id,
        displayName: name,
        parameters: rowId ? { rowId } : undefined,
      });
    },
  });

  return {
    ...state,
    historyTime,
    historyDateTime,
  };
}
