import type { IpcRenderer } from 'electron';
import {
  MARKDOWN_REVISION_SETTINGS_GET_CHANNEL,
  MARKDOWN_REVISION_SETTINGS_SET_CHANNEL,
  type MarkdownRevisionSettings,
} from '@app/schemas';

export function buildMarkdownRevisionSettingsPreloadApi(ipc: IpcRenderer) {
  return {
    getSettings: (): Promise<unknown> => ipc.invoke(MARKDOWN_REVISION_SETTINGS_GET_CHANNEL),
    setSettings: (request: MarkdownRevisionSettings): Promise<unknown> =>
      ipc.invoke(MARKDOWN_REVISION_SETTINGS_SET_CHANNEL, request),
  };
}
