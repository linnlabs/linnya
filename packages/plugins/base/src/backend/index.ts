import { rowChanged } from '../shared/features/rowWindow/messages';
import { rowIpc } from './adapters/rowIpc';
import { createBaseRows } from './features/rowWindow/runtime';
import type { OpenBaseRecords, CreateBaseTableTag } from './adapters/baseHost';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { createBaseCli } from '../cli';
import { baseManifest, basePluginMeta } from '../shared/manifest/basePlugin';
import { createBaseDocumentHook } from './features/baseDocument/documentHook';
import {
  baseDocumentMigration,
  baseColumnChangeMigration,
} from './features/baseDocument/migration';

export function createBaseBackendPlugin(
  open?: OpenBaseRecords,
  createTag?: CreateBaseTableTag
): PluginBackendContribution {
  const rowsFor = createBaseRows(open);
  return {
    ipc: rowIpc(rowsFor),
    rendererPush: { channels: [rowChanged] },
    meta: basePluginMeta,
    ownedTables: baseManifest.ownedTables,
    pluginMigrations: [baseDocumentMigration, baseColumnChangeMigration],
    documentTypeHooks: [createBaseDocumentHook(open, createTag)],
    pluginCli: createBaseCli(rowsFor),
  };
}
export const backendPlugin = createBaseBackendPlugin();
