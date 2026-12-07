import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { basePluginCli } from '../cli';
import { baseManifest, basePluginMeta } from '../shared/manifest/basePlugin';
import { baseDocumentHook } from './features/baseDocument/documentHook';
import { baseDocumentMigration } from './features/baseDocument/migration';

export const backendPlugin: PluginBackendContribution = {
  meta: basePluginMeta,
  ownedTables: baseManifest.ownedTables,
  pluginMigrations: [baseDocumentMigration],
  documentTypeHooks: [baseDocumentHook],
  pluginCli: basePluginCli,
};
