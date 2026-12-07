import type { OpenBaseRecords } from './adapters/baseHost';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { basePluginCli } from '../cli';
import { baseManifest, basePluginMeta } from '../shared/manifest/basePlugin';
import { createBaseDocumentHook } from './features/baseDocument/documentHook';
import { baseDocumentMigration } from './features/baseDocument/migration';

export function createBaseBackendPlugin(open?: OpenBaseRecords): PluginBackendContribution {
  return {
    meta: basePluginMeta,
    ownedTables: baseManifest.ownedTables,
    pluginMigrations: [baseDocumentMigration],
    documentTypeHooks: [createBaseDocumentHook(open)],
    pluginCli: basePluginCli,
  };
}
export const backendPlugin = createBaseBackendPlugin();
