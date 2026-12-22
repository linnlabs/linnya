import type { IpcRenderer } from 'electron';
import * as contract from '@app/schemas/icon-library-requests';

export function buildIconLibraryPreloadApi(ipc: IpcRenderer) {
  return {
    list: (): Promise<unknown> => ipc.invoke(contract.ICON_LIBRARY_LIST_CHANNEL, {}),
    read: (request: contract.IconLibraryReadRequest): Promise<unknown> => ipc.invoke(contract.ICON_LIBRARY_READ_CHANNEL, request),
    import: (request: contract.IconLibraryImportRequest): Promise<unknown> => ipc.invoke(contract.ICON_LIBRARY_IMPORT_CHANNEL, request),
    rename: (request: contract.IconLibraryRenameRequest): Promise<unknown> => ipc.invoke(contract.ICON_LIBRARY_RENAME_CHANNEL, request),
    remove: (request: contract.IconLibraryRemoveRequest): Promise<unknown> => ipc.invoke(contract.ICON_LIBRARY_REMOVE_CHANNEL, request),
    onChanged(listener: () => void): () => void {
      const receive = () => listener();
      ipc.on(contract.ICON_LIBRARY_CHANGED_CHANNEL, receive);
      return () => { ipc.removeListener(contract.ICON_LIBRARY_CHANGED_CHANNEL, receive); };
    },
  };
}
