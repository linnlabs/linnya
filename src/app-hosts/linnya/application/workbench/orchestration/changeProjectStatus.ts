import type { WorkbenchProjectStatus, WorkbenchProjectStatusInput } from '@app/schemas/workbench';
import type { ProjectStatusAuthor, ProjectStatusStore } from '../definitions/projectStatus';

/** 署名只取自调用入口，用户改写后不能留下上一位 Agent 的来源对话。 */
export function changeProjectStatus(store: ProjectStatusStore, input: {
  projectId: string;
  status: WorkbenchProjectStatusInput | null;
  author: ProjectStatusAuthor;
  at: number;
}): WorkbenchProjectStatus | null {
  const { author, status } = input;
  const next = status && {
    ...status, updated_at: input.at, updated_by: author.kind,
    conversation_id: author.kind === 'agent' ? author.conversationId : null,
  };
  store.replace(input.projectId, next);
  return next;
}
