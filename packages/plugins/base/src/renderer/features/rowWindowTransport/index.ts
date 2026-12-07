import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import type { BaseRowWindowSource } from '../../../shared/definitions/rowWindow';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  changesSchema,
  countSchema,
  pageSchema,
  rowChanged,
  rowInvoke,
  writeReceiptSchema,
} from '../../../shared/features/rowWindow/messages';

export function createBaseRendererRowSource(): BaseRowWindowSource {
  async function invoke(message: unknown) {
    const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, rowInvoke, message);
    if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
    return reply.data;
  }
  return {
    async readWindow(request) {
      return pageSchema.parse(await invoke({ op: 'window', request }));
    },
    async count(request) {
      return countSchema.parse(await invoke({ op: 'count', request }));
    },
    async locate(request, rowId) {
      return countSchema.nullable().parse(await invoke({ op: 'locate', request, rowId }));
    },
    async writeCell(request) {
      return writeReceiptSchema.parse(await invoke({ op: 'write', request }));
    },
    subscribe(containerId, listener) {
      return onRendererPluginPush(basePluginMeta.id, rowChanged, payload => {
        for (const change of changesSchema.parse(payload).changes)
          if (change.containerId === containerId) listener(change);
      });
    },
  };
}
