import type { InboxStore } from '../definitions/inbox';
import { InboxRequestError } from '../definitions/inbox';
import {
  InboxEntrySchema, InboxReceiveSchema,
  type InboxConfigureRequest, type InboxListRequest, type InboxOverviewRequest, type InboxReceipt, type InboxUpdateRequest,
  type InboxSignal,
} from '@app/schemas/inbox';

export function createProjectInbox(store: InboxStore, publish: (signal: InboxSignal) => void) {
  function requireProject(projectId: string) {
    if (!store.projectAvailable(projectId)) throw new InboxRequestError('project_unavailable');
  }
  function requireTarget(project: string, target: string | null | undefined) {
    if (target && !store.canDeliver(project, target)) throw new InboxRequestError('conversation_unavailable');
  }

  return {
    receive(projectId: string, body: unknown): InboxReceipt {
      const { entries } = InboxReceiveSchema.parse(body);
      const reminders: string[] = [];
      const results: InboxReceipt['results'] = store.write(() => {
        requireProject(projectId);
        const settings = store.settings(projectId);
        const linked = settings.conversation_id;
        const target = linked && store.canDeliver(projectId, linked) ? linked : null;
        return entries.map((value): InboxReceipt['results'][number] => {
          const entry = InboxEntrySchema.safeParse(value);
          if (!entry.success) return { status: 'rejected', field: entry.error.issues[0].path.join('.') };
          const result = store.insert(projectId, entry.data, target);
          if (result.status === 'created' && entry.data.notify && !settings.muted) reminders.push(result.id);
          return result;
        });
      });

      // 只在整批提交后通知。重投原编号既不重新打开记录，也不重复打扰。
      if (results.some(result => result.status === 'created')) {
        publish({ project_id: projectId, ...(reminders.length ? { notice: {
          project_id: projectId, count: reminders.length, item_id: reminders.length === 1 ? reminders[0] : null,
        } } : {}) });
      }
      return { results };
    },
    overview(request: InboxOverviewRequest) {
      if (request.project_id) requireProject(request.project_id);
      return store.overview(request);
    },
    pendingTotal: () => store.pendingTotal(),
    list(request: InboxListRequest) {
      requireProject(request.project_id);
      return store.list(request);
    },
    configure(request: InboxConfigureRequest) {
      const settings = store.write(() => {
        requireProject(request.project_id);
        requireTarget(request.project_id, request.conversation_id);
        return store.configure(request);
      });
      publish({ project_id: request.project_id });
      return settings;
    },
    update(request: InboxUpdateRequest) {
      const item = store.write(() => {
        const { project_id: project, item_id: id } = request;
        requireProject(project);
        const current = store.item(project, id);
        if (!current) throw new InboxRequestError('item_unavailable');
        if (request.action === 'deliver') {
          requireTarget(project, request.conversation_id);
          // 上一次送给谁是用户明确选定的。重复点击不能换掉正在交付的目标。
          if (current.delivery !== 'none') {
            if (current.conversation_id === request.conversation_id) return current;
            throw new InboxRequestError('already_addressed');
          }
        }
        return store.update(request);
      });
      publish({ project_id: request.project_id });
      return item;
    },
  };
}
export type ProjectInbox = ReturnType<typeof createProjectInbox>;
