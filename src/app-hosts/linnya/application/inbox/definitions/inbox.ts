import type {
  InboxConfigureRequest, InboxEntry, InboxItem, InboxListRequest, InboxOverviewPage, InboxOverviewRequest, InboxPage, InboxSettings, InboxUpdateRequest,
} from '@app/schemas/inbox';

export interface InboxStore {
  write<T>(operation: () => T): T;
  projectAvailable(projectId: string): boolean;
  canDeliver(projectId: string, conversationId: string): boolean;
  settings(projectId: string): InboxSettings;
  configure(input: InboxConfigureRequest): InboxSettings;
  insert(projectId: string, entry: InboxEntry, target: string | null): { id: string; status: 'created' | 'duplicate' };
  overview(input: InboxOverviewRequest): InboxOverviewPage;
  pendingTotal(): number;
  list(input: InboxListRequest): InboxPage;
  item(projectId: string, id: string): InboxItem | undefined;
  update(input: InboxUpdateRequest): InboxItem;
}

export class InboxRequestError extends Error {
  constructor(readonly code: 'project_unavailable' | 'conversation_unavailable' | 'item_unavailable' | 'already_addressed') {
    super(code);
  }
}
