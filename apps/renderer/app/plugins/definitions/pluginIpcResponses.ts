import {
  PluginDiskSpaceShortfallSchema,
  PluginManifestCapabilitySchema,
  PluginManifestReleaseNoteSchema,
  PluginOperationErrorCodeSchema,
} from '@app/schemas';
import { z } from 'zod';

const nonBlank = z.string().refine(value => value.trim().length > 0);
const meta = z.looseObject({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  developer: z.string(),
  builtin: z.boolean(),
});

// 状态是 Host 投影，保留其它展示字段；manifest 只负责其中的能力和版本说明结构。
const state = z.looseObject({
  meta,
  state: z.enum(['enabled', 'disabled', 'missing']),
  runtimeUnavailable: z.literal(true).optional(),
  pendingRestartVersion: z.string().optional(),
  awaitingMigration: z.boolean().optional(),
});

export const PluginStatesSchema = z.array(state);
export const PluginStoreListSchema = z.object({
  remoteServiceEnabled: z.boolean(),
  items: z.array(state.extend({ bundledSourceAvailable: z.boolean().optional() })),
});

const capability = PluginManifestCapabilitySchema.extend({
  name: nonBlank,
  description: z.string().optional(),
}).loose();
const releaseNote = PluginManifestReleaseNoteSchema.extend({
  version: nonBlank,
  title: z.string().optional(),
  description: z.string().optional(),
}).loose();
export const PluginStoreDetailSchema = state.extend({
  sizeBytes: z.number().nonnegative().refine(Number.isInteger).optional(),
  homepage: z.string().optional(),
  details: z.array(nonBlank).optional(),
  releaseNotes: z.array(releaseNote).optional(),
  skills: z.array(capability).optional(),
  agents: z.array(capability).optional(),
});

const pluginResult = z.looseObject({ pluginId: z.string() });
const failure = pluginResult.extend({
  error: z.string(),
  errorCode: PluginOperationErrorCodeSchema.optional(),
});
const install = pluginResult.extend({ version: z.string() });
export const PluginRemoteInstallSchema = z.discriminatedUnion('status', [
  install.extend({ status: z.literal('awaiting-restart'), restartRequired: z.literal(true) }),
  install.extend({
    status: z.literal('installed'), previousVersion: z.string().nullable(), restartRequired: z.boolean(),
  }),
  install.extend({
    status: z.literal('skipped'), reason: z.enum(['current', 'incompatible']), detail: z.string().optional(),
  }),
  failure.extend({
    status: z.literal('failed'), version: z.string().nullable(), diskSpace: PluginDiskSpaceShortfallSchema.optional(),
  }),
]);

const update = pluginResult.extend({ currentVersion: z.string().nullable(), latestVersion: z.string() });
export const PluginRemoteUpdateCheckSchema = z.discriminatedUnion('status', [
  update.extend({ status: z.literal('available'), minApp: z.string().optional(), rendererUi: z.string().optional() }),
  update.extend({ status: z.literal('current'), currentVersion: z.string() }),
  update.extend({ status: z.literal('incompatible'), detail: z.string() }),
  failure.extend({ status: z.literal('failed'), currentVersion: z.string().nullable(), latestVersion: z.string().nullable() }),
]);
