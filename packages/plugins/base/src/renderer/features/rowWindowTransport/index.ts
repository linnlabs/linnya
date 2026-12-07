import {
  tagsResult,
  rolesResult,
  setRolesResult,
  previewResult,
  changeResult,
} from '../../../shared/features/columnManagement/messages';
import { layoutSchema } from '../../../shared/features/baseDocument/layout';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import {
  rowEditSchema,
  rowBatchSchema,
  pasteReceiptSchema,
  chunkReceiptSchema,
  savedColumnsSchema,
} from '../../../shared/features/gridOperations/messages';
import type {
  BaseRowWindowSource,
  BaseColumnOperations,
  BaseGridOperations,
} from '../../../shared/definitions/rowWindow';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  changesSchema,
  backlinksResult,
  countSchema,
  groupsResult,
  findResult,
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
export function subscribeRelationTargetChanges(refresh: () => void) {
  return onRendererPluginPush(basePluginMeta.id, rowChanged, payload => {
    if (changesSchema.parse(payload).targetsChanged) refresh();
  });
}
export async function readCurrentLayout(containerId: string) {
  return layoutSchema.parse(await invoke({ op: 'layout', request: { containerId } }));
}
export function createBaseRendererRowSource(): BaseRowWindowSource &
  Required<Pick<BaseRowWindowSource, 'groups' | 'find'>> & {
    operations: BaseGridOperations & Required<Pick<BaseGridOperations, 'moveRows' | 'deleteRows'>>;
    columnOperations: BaseColumnOperations;
  } {
  return {
    async readBacklinks(containerId, rowId) {
      return backlinksResult.parse(
        await invoke({ op: 'backlinks', request: { containerId, rowId } })
      );
    },
    columnOperations: {
      async readRoles(request) {
        return rolesResult.parse(await invoke({ op: 'columnRoles', request }));
      },
      async setRoles(request) {
        return setRolesResult.parse(await invoke({ op: 'columnSetRoles', request }));
      },
      async listTags(containerId) {
        return tagsResult.parse(await invoke({ op: 'columnTags', request: { containerId } }))
          .result;
      },
      async previewType(request) {
        return previewResult.parse(await invoke({ op: 'columnPreview', request }));
      },
      async apply(request) {
        return changeResult.parse(await invoke({ op: 'columnChange', request }));
      },
    },
    operations: {
      async addRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'addRow', request }));
      },
      async moveRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'moveRow', request }));
      },
      async moveRows(request) {
        return rowBatchSchema.parse(await invoke({ op: 'moveRows', request }));
      },
      async deleteRows(request) {
        return rowBatchSchema.parse(await invoke({ op: 'deleteRows', request }));
      },
      async restoreRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'restoreRow', request }));
      },
      async deleteRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'deleteRow', request }));
      },
      async writeCellChunks(request) {
        return chunkReceiptSchema.parse(await invoke({ op: 'writeCellChunks', request }));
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
    async groups(request, columnId) {
      return groupsResult.parse(await invoke({ op: 'groups', request, columnId }));
    },
    async find(request, search) {
      return findResult.parse(await invoke({ op: 'find', request, search }));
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
