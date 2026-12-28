import type { IpcRenderer } from 'electron';
import * as contract from '@app/schemas/inbox';

export function buildInboxPreloadApi(ipc: IpcRenderer) {
  return {
    automation: (request: contract.InboxAutomationRequest): Promise<unknown> => ipc.invoke(contract.INBOX_AUTOMATION, request),
    overview: (request: contract.InboxOverviewRequest): Promise<unknown> => ipc.invoke(contract.INBOX_OVERVIEW, request),
    pendingTotal: (): Promise<unknown> => ipc.invoke(contract.INBOX_PENDING_TOTAL),
    list: (request: contract.InboxListRequest): Promise<unknown> => ipc.invoke(contract.INBOX_LIST, request),
    update: (request: contract.InboxUpdateRequest): Promise<unknown> => ipc.invoke(contract.INBOX_UPDATE, request),
    configure: (request: contract.InboxConfigureRequest): Promise<unknown> => ipc.invoke(contract.INBOX_CONFIGURE, request),
    onChanged(listener: (projectId: string) => void): () => void {
      const receive = (_event: unknown, id: string) => listener(id);
      ipc.on(contract.INBOX_CHANGED, receive);
      return () => { ipc.removeListener(contract.INBOX_CHANGED, receive); };
    },
    onNotify(listener: (event: contract.InboxNotice, open: boolean) => void): () => void {
      const receive = (_event: unknown, notice: contract.InboxNotice, open?: boolean) => listener(notice, open === true);
      ipc.on(contract.INBOX_NOTIFY, receive);
      return () => { ipc.removeListener(contract.INBOX_NOTIFY, receive); };
    },
  };
}
