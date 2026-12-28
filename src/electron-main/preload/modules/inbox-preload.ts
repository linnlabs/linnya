import type { IpcRenderer } from 'electron';
import * as contract from '@app/schemas/inbox';

export function buildInboxPreloadApi(ipc: IpcRenderer) {
  function subscribe(channel: string, listener: (projectId: string) => void) {
    const receive = (_event: unknown, id: string) => listener(id);
    ipc.on(channel, receive);
    return () => { ipc.removeListener(channel, receive); };
  }
  return {
    automation: (request: contract.InboxAutomationRequest): Promise<unknown> => ipc.invoke(contract.INBOX_AUTOMATION, request),
    overview: (request: contract.InboxOverviewRequest): Promise<unknown> => ipc.invoke(contract.INBOX_OVERVIEW, request),
    list: (request: contract.InboxListRequest): Promise<unknown> => ipc.invoke(contract.INBOX_LIST, request),
    update: (request: contract.InboxUpdateRequest): Promise<unknown> => ipc.invoke(contract.INBOX_UPDATE, request),
    configure: (request: contract.InboxConfigureRequest): Promise<unknown> => ipc.invoke(contract.INBOX_CONFIGURE, request),
    onChanged: (listener: (id: string) => void) => subscribe(contract.INBOX_CHANGED, listener),
    onRegistrationChanged: (listener: (id: string) => void) => subscribe(contract.INBOX_REGISTRATION_CHANGED, listener),
    onNotify(listener: (event: contract.InboxNotice, open: boolean) => void): () => void {
      const receive = (_event: unknown, notice: contract.InboxNotice, open?: boolean) => listener(notice, open === true);
      ipc.on(contract.INBOX_NOTIFY, receive);
      return () => { ipc.removeListener(contract.INBOX_NOTIFY, receive); };
    },
  };
}
