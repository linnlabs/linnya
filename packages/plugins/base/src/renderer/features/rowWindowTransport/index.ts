import { layoutSchema } from '../../../shared/features/baseDocument/layout';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import {
  rowEditSchema,
  pasteReceiptSchema,
  savedColumnsSchema,
} from '../../../shared/features/gridOperations/messages';
import type {
  BaseRowWindowSource,
  BaseGridOperations,
} from '../../../shared/definitions/rowWindow';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  changesSchema,
  countSchema,
  pageSchema,
  rowChanged,
  rowInvoke,
  writeReceiptSchema,
} from '../../../shared/features/rowWindow/messages';

async function invoke(message: unknown) {
  const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, rowInvoke, message);
  if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
  return reply.data;
}
export async function readCurrentLayout(containerId: string) {
  return layoutSchema.parse(await invoke({ op: 'layout', request: { containerId } }));
}
export function createBaseRendererRowSource(): BaseRowWindowSource & {
  operations: BaseGridOperations;
} {
  return {
    operations: {
      async addRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'addRow', request }));
      },
      async moveRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'moveRow', request }));
      },
      async deleteRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'deleteRow', request }));
      },
      async writeCells(request) {
        return pasteReceiptSchema.parse(await invoke({ op: 'writeCells', request }));
      },
      async saveViewColumns(request) {
        return savedColumnsSchema.parse(await invoke({ op: 'saveViewColumns', request }));
      },
    },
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
