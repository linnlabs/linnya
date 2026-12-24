import { Logger } from '@plugin/backend/workspaceRuntime';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { SLIDES_IPC_CHANNELS } from '@plugin/slides/shared/ipc';
import { isSlidesDocumentEnabled, slidesBackendMetadata, SLIDES_RUNTIME_EFFECT_ID } from './definitions/slidesBackend';
import {
  activateSharedPptCoordinatorRuntime,
  deactivateSharedPptCoordinatorRuntime,
} from './coordinator';
import { decorateSlidesToolContext } from './toolContext/decorateSlidesToolContext';
import { copyPresentationCoordinatorBindingToToolContext } from './tools/toolContextBinding';
import { createSlidesDocumentHookRuntime } from './documentHook/createSlidesDocumentHookRuntime';
import { createPresentationDocumentTypeBackendHook } from './documentHook/presentationDocumentTypeBackendHook';
import {
  slidesDocumentHistoryCapability,
  slidesDocumentPreviewCapability,
  slidesDocumentVersionDiffCapability,
} from './documentHook/createSlidesDocumentHookRuntime';
import { registerSlidesIpcHandlers } from './ipc/registerSlidesIpcHandlers';
import { pptComposeProfile } from './sandbox/pptComposeProfile';
import { slidesToolManifest } from './toolManifest';
import { createSlidesRasterWorkerDefinition } from './features/slideRasterWorker';
import {
  createBrushArtworkWorkerDefinition,
  createPresentationBrushArtworkGenerator,
} from './features/presentationBrushArtworkGeneration';
import { slidesPluginCli } from './features/presentationCli';

export type {
  SlidesDocumentHookRuntime,
  SlidesDocumentHookRuntimeFactory,
} from './documentHook/presentationDocumentHookRuntime';

export const SLIDES_BACKEND_AVAILABLE = true;

export { slidesAgentDefinitions } from './definitions/slidesBackend';

export const presentationDocumentTypeBackendHook = {
  ...createPresentationDocumentTypeBackendHook(createSlidesDocumentHookRuntime),
  history: slidesDocumentHistoryCapability,
  versionDiff: slidesDocumentVersionDiffCapability,
  preview: slidesDocumentPreviewCapability,
};

/**
 * 阶段 5AZ：backend contribution 装配点已反转到插件包。
 *
 * 中文说明：
 * - coordinator factory、document hook runtime、IPC coordinator 装配已在 5BA
 *   随 `createPptCoordinator` 进包；
 * - 5BB：tool context decorator 也已进包，启停门禁与 VFS 解析改走通用平台门面
 *   `@plugin/backend/pluginRuntime` / `@plugin/backend/workspaceRuntime`，
 *   `slidesLegacyBackend` 过渡桥已整体删除；
 * - sandbox profile / agent / IPC registrar 本体均已归包。
 */
export const slidesBackendPlugin = {
  ...slidesBackendMetadata,
  toolClasses: slidesToolManifest.classes,
  toolContextDecorators: [{
    toolNames: slidesToolManifest.allNames,
    decorate: decorateSlidesToolContext,
  }],
  toolContextBindingMigrators: [{
    migrate: copyPresentationCoordinatorBindingToToolContext,
  }],
  documentTypeHooks: [{
    ...presentationDocumentTypeBackendHook,
    isEnabled: isSlidesDocumentEnabled,
  }],
  ipc: {
    channels: SLIDES_IPC_CHANNELS,
    register: registerSlidesIpcHandlers,
  },
  runtimeEffects: [{
    id: SLIDES_RUNTIME_EFFECT_ID,
    activate: () => activateSharedPptCoordinatorRuntime({
      brushArtworkGenerator: createPresentationBrushArtworkGenerator(),
    }),
    deactivate: deactivateSharedPptCoordinatorRuntime,
  }],
  sandboxProfiles: [pptComposeProfile],
  hiddenWorkers: [
    createSlidesRasterWorkerDefinition({ logger: new Logger('SlidesRaster') }),
    createBrushArtworkWorkerDefinition(),
  ],
  pluginCli: slidesPluginCli,
} satisfies PluginBackendContribution;

export const backendPlugin = slidesBackendPlugin;
