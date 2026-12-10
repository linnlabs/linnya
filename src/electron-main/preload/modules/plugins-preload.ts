import { observeUserActions } from './observeUserActions';
import { RECORD_CLAIM_REVOCATION_CHANNEL, type RecordClaimRevocationTargets } from '@app/schemas';
import { buildGenerationPreloadApi } from './generation-preload';
import type { IpcRenderer, IpcRendererEvent } from 'electron';
import { PluginInstallProgressEventSchema, type PluginInstallProgressEvent } from '@app/schemas';

function isPluginPushEnvelope(value: unknown): value is {
  readonly pluginId: string;
  readonly channel: string;
  readonly payload: unknown;
} {
  return typeof value === 'object'
    && value !== null
    && typeof Reflect.get(value, 'pluginId') === 'string'
    && typeof Reflect.get(value, 'channel') === 'string';
}

export function buildPluginsPreloadApi(ipcRenderer: IpcRenderer, inUserAction = observeUserActions()) {
  return {
    ...buildGenerationPreloadApi(ipcRenderer, inUserAction),
    async invokePluginClaimRevocation(pluginId: string, channel: string, target: RecordClaimRevocationTargets, payload: unknown) {
      if (!inUserAction()) return { success: false, error: 'user_interface_required' };
      return ipcRenderer.invoke(RECORD_CLAIM_REVOCATION_CHANNEL, { pluginId, channel, target, payload });
    },
    'plugin:invoke': (pluginId: string, channel: string, payload: unknown) =>
      ipcRenderer.invoke('plugin:invoke', { pluginId, channel, payload }),
    'plugin:onPush': (
      pluginId: string,
      channel: string,
      callback: (payload: unknown) => void,
    ) => {
      const handler = (_event: IpcRendererEvent, envelope: unknown) => {
        if (!isPluginPushEnvelope(envelope)) return;
        if (envelope.pluginId !== pluginId || envelope.channel !== channel) return;
        callback(envelope.payload);
      };
      ipcRenderer.on('plugin:push', handler);
      return () => ipcRenderer.removeListener('plugin:push', handler);
    },
    plugins: {
      list: () => ipcRenderer.invoke('plugins:list'),
      storeList: () => ipcRenderer.invoke('plugins:store-list'),
      remoteCatalog: () => ipcRenderer.invoke('plugins:remote-catalog'),
      getDetail: (pluginId: string) => ipcRenderer.invoke('plugins:get-detail', pluginId),
      diagnostics: () => ipcRenderer.invoke('plugins:diagnostics'),
      rendererEntries: () => ipcRenderer.invoke('plugins:renderer-entries'),
      checkRemoteUpdate: (pluginId: string) => ipcRenderer.invoke('plugins:checkRemoteUpdate', pluginId),
      installFromRemote: (pluginId: string) => ipcRenderer.invoke('plugins:installFromRemote', pluginId),
      cancelRemoteInstall: (pluginId: string) => ipcRenderer.invoke('plugins:cancelRemoteInstall', pluginId),
      installBundled: (pluginId: string) => ipcRenderer.invoke('plugins:installBundled', pluginId),
      uninstall: (pluginId: string, options?: { deleteData?: boolean }) =>
        ipcRenderer.invoke('plugins:uninstall', { pluginId, ...options }),
      cleanupData: (pluginId: string) => ipcRenderer.invoke('plugins:cleanup-data', pluginId),
      stopCleanup: (pluginId: string) => ipcRenderer.invoke('plugins:stop-cleanup', pluginId),
      setDataMeasurementPaused: (pluginId: string, paused: boolean) =>
        ipcRenderer.invoke('plugins:set-data-measurement-paused', { pluginId, paused }),
      revealData: (pluginId: string) => ipcRenderer.invoke('plugins:reveal-data', pluginId),
      setEnabled: (pluginId: string, enabled: boolean) =>
        ipcRenderer.invoke('plugins:set-enabled', pluginId, enabled),
      onChanged: (cb: () => void) => {
        const handler = () => cb();
        ipcRenderer.on('plugins-changed', handler);
        return () => ipcRenderer.removeListener('plugins-changed', handler);
      },
      onDataChanged: (callback: (pluginId: string) => void) => {
        const handler = (_event: IpcRendererEvent, value: unknown) => {
          if (typeof value === 'string') callback(value);
        };
        ipcRenderer.on('plugins-data-changed', handler);
        return () => ipcRenderer.removeListener('plugins-data-changed', handler);
      },
      onInstallProgress: (callback: (event: PluginInstallProgressEvent) => void) => {
        const handler = (_event: IpcRendererEvent, value: unknown) => {
          const parsed = PluginInstallProgressEventSchema.safeParse(value);
          if (parsed.success) callback(parsed.data);
        };
        ipcRenderer.on('plugins-install-progress', handler);
        return () => ipcRenderer.removeListener('plugins-install-progress', handler);
      },
    },
  };
}
