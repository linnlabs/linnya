import type { WorkbenchProjectStatus } from '@app/schemas/workbench';

export interface ProjectStatusStore {
  list(projectId?: string): ReadonlyMap<string, WorkbenchProjectStatus>;
  replace(projectId: string, status: WorkbenchProjectStatus | null): void;
}

export type ProjectStatusAuthor = { kind: 'user' } | { kind: 'agent'; conversationId: string };
