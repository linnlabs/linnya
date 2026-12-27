import type { WorkbenchProjectStatus, WorkbenchProjectStatusInput } from '@app/schemas/workbench';

export interface ProjectStatusStore {
  list(projectId?: string): ReadonlyMap<string, WorkbenchProjectStatus>;
  append(projectId: string, status: WorkbenchProjectStatusInput | null,
    attribution: Pick<WorkbenchProjectStatus, 'updated_at' | 'updated_by' | 'conversation_id'>): void;
}

export type ProjectStatusAuthor = { kind: 'user' } | { kind: 'agent'; conversationId: string };
