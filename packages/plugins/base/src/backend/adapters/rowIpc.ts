import { columnMessage } from '../../shared/features/columnManagement/messages';
import { executeColumnMessage } from '../features/columnManagement/executeMessage';
import { z } from 'zod';
import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { gridMessageSchema } from '../../shared/features/gridOperations/messages';
import { editGridRow } from '../features/gridOperations/rowEdits';
import { pasteCells, pasteCellChunks } from '../features/gridOperations/paste';
import { saveViewColumns } from '../features/gridOperations/saveViewColumns';
import type { BackendPluginIpcContribution } from '@plugin/backend/pluginContribution';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { rowInvoke, rowMessageSchema } from '../../shared/features/rowWindow/messages';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import { readLayout, requireBaseProject } from '../features/baseDocument/content';
import { baseDatabase } from './baseHost';

const messageSchema = z.union([rowMessageSchema, gridMessageSchema, columnMessage]);
export function rowIpc(rowsFor: BaseRowsFor): BackendPluginIpcContribution {
  return {
    channels: [rowInvoke],
    register(manager, register) {
      register(basePluginMeta.id, rowInvoke, (event, payload) => {
        assertPluginRuntimeEnabled({
          pluginId: basePluginMeta.id,
          pluginName: basePluginMeta.name,
          action: '读取或更新行',
        });
        const msg = messageSchema.parse(payload);
        if (
          !manager ||
          typeof manager !== 'object' ||
          !('getServices' in manager) ||
          typeof manager.getServices !== 'function'
        )
          throw new Error('缺少工作区服务。');
        const db = baseDatabase(manager.getServices());
        const projectId = requireBaseProject(db, msg.request.containerId);
        if (msg.op === 'layout') return readLayout(db, msg.request.containerId);
        if (msg.op === 'saveViewColumns')
          return saveViewColumns(
            db,
            projectId,
            msg.request,
            readBackendPluginRendererContext(event)?.recordDocumentChange
          );
        if (
          msg.op === 'columnRoles' ||
          msg.op === 'columnSetRoles' ||
          msg.op === 'columnTags' ||
          msg.op === 'columnPreview' ||
          msg.op === 'columnChange'
        )
          return executeColumnMessage(
            db,
            projectId,
            msg,
            readBackendPluginRendererContext(event)?.recordDocumentChange
          );
        const runtime = rowsFor(db, projectId);
        const { source } = runtime;
        switch (msg.op) {
          case 'backlinks':
            return source.readBacklinks(msg.request.containerId, msg.request.rowId);
          case 'addRow':
          case 'moveRow':
          case 'restoreRow':
          case 'deleteRow':
            return editGridRow(runtime, msg);
          case 'writeCellChunks':
            return pasteCellChunks(runtime, msg.request.containerId, msg.request.cells);
          case 'writeCells':
            return pasteCells(db, runtime, msg.request.containerId, msg.request.cells);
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
