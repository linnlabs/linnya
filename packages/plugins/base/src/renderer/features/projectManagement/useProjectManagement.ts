import { useHistoryTime, useLocalization } from '@app/localization';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import { toRef } from 'vue';
import { createProjectTable } from '../baseDocument/createProjectTable';
import { observeProject } from './contribution';
import { useProjectManagementState } from './useProjectManagementState';

export { useProjectManagementState } from './useProjectManagementState';
export type {
  CreateProjectTableOutcome,
  CreateProjectTableResult,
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
    resolveUserMessage: message =>
      t({
        key: message.key,
        fallback: message.fallback ?? message.key,
        ...(message.params ? { params: message.params } : {}),
      }),
    formatScheduledDate: iso => scheduledDate(iso),
    observeProject,
    createTable: name => createProjectTable(props.projectId, name),
    openDocument: async (id, name, rowId) => {
      await getWorkspaceNavigationPort().openDocumentTarget({
        type: 'base',
        projectId: props.projectId,
        documentId: id,
        displayName: name,
        parameters: rowId ? { recordId: rowId } : undefined,
      });
    },
  });

  return {
    ...state,
    historyTime,
    historyDateTime,
  };
}
