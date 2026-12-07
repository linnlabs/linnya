import type { BackendPluginIpcContribution } from '@plugin/backend/pluginContribution';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { rowInvoke, rowMessageSchema } from '../../shared/features/rowWindow/messages';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import { requireBaseProject } from '../features/baseDocument/content';
import { baseDatabase } from './baseHost';

export function rowIpc(rowsFor: BaseRowsFor): BackendPluginIpcContribution {
  return {
    channels: [rowInvoke],
    register(manager, register) {
      register(basePluginMeta.id, rowInvoke, (_event, payload) => {
        assertPluginRuntimeEnabled({
          pluginId: basePluginMeta.id,
          pluginName: basePluginMeta.name,
          action: '读取或更新行',
        });
        const msg = rowMessageSchema.parse(payload);
        if (
          !manager ||
          typeof manager !== 'object' ||
          !('getServices' in manager) ||
          typeof manager.getServices !== 'function'
        )
          throw new Error('缺少工作区服务。');
        const db = baseDatabase(manager.getServices());
        const projectId = requireBaseProject(db, msg.request.containerId);
        const { source } = rowsFor(db, projectId);
        switch (msg.op) {
          case 'window':
            return source.readWindow(msg.request);
          case 'count':
            return source.count(msg.request);
          case 'locate':
            return source.locate(msg.request, msg.rowId);
          case 'write':
            return source.writeCell(msg.request);
        }
      });
    },
  };
}
