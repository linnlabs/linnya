import type { DocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import { onFirstUse, type PluginBackendContribution } from '@plugin/backend/pluginContribution';
import { SLIDES_IPC_CHANNELS } from '@plugin/slides/shared/ipc';
import { isSlidesDocumentEnabled, slidesBackendMetadata, SLIDES_RUNTIME_EFFECT_ID } from './definitions/slidesBackend';
import { slidesDocumentIdentity, SLIDES_DIFF_MODES, slidesPreviewSettings } from './documentHook/definitions/slidesDocumentHook';
import { brushArtworkWorkerSettings } from './features/presentationBrushArtworkGeneration/definitions/brushArtworkWorkerSettings';
import { readPresentationVfsContent } from './documentHook/infrastructure/readPresentationVfsContent';
import { readSlidesProjectCharCount } from './documentHook/infrastructure/readSlidesProjectCharCount';
import { resolveBrushArtworkWorkerPaths } from './features/presentationBrushArtworkGeneration/functions/resolveBrushArtworkWorkerPaths';
import { slidesRasterWorkerSettings } from './features/slideRasterWorker/definitions/slidesRasterWorkerSettings';
import { resolveSlidesRasterWorkerPaths } from './features/slideRasterWorker/functions/resolveSlidesRasterWorkerPaths';
import { resolveSlidesWorkerLocation } from './infrastructure/resolveSlidesWorkerLocation';
import { pptComposeSettings } from './sandbox/definitions/pptComposeSettings';
import { slidesToolManifest } from './definitions/slidesToolManifest';

const runtime = resolveSlidesWorkerLocation();
const workerCodecs = {
  createRequestPayload: onFirstUse,
  parseResponsePayload: onFirstUse,
  parseReadyPayload: onFirstUse,
  createCancelPayload: onFirstUse,
  extractRequestIdFromInvalidPayload: onFirstUse,
};

export const backendPlugin: PluginBackendContribution<DocumentTypeBackendHook> = {
  ...slidesBackendMetadata,
  toolClasses: slidesToolManifest.classes,
  toolContextDecorators: [{ toolNames: slidesToolManifest.allNames, decorate: onFirstUse }],
  toolContextBindingMigrators: [{ migrate: onFirstUse }],
  documentTypeHooks: [{
    ...slidesDocumentIdentity,
    isEnabled: isSlidesDocumentEnabled,
    formatCreateObservation: onFirstUse,
    formatWriteObservation: onFirstUse,
    createDocument: onFirstUse,
    writeDocument: onFirstUse,
    duplicateDocument: onFirstUse,
    readDocument: onFirstUse,
    // 项目概览的字数和全项目搜索都会调用这两项，它们只查数据库，不能为此启动文稿引擎。
    readVfsContent: readPresentationVfsContent,
    readProjectCharCount: readSlidesProjectCharCount,
    history: { list: onFirstUse, restore: onFirstUse },
    versionDiff: {
      supportedModes: SLIDES_DIFF_MODES,
      listRetained: onFirstUse,
      resolveAndReadDiffPair: onFirstUse,
    },
    preview: { ...slidesPreviewSettings, getRevision: onFirstUse, render: onFirstUse },
  }],
  ipc: { channels: SLIDES_IPC_CHANNELS, register: onFirstUse },
  runtimeEffects: [{ id: SLIDES_RUNTIME_EFFECT_ID, activate: onFirstUse, deactivate: onFirstUse }],
  sandboxProfiles: [{
    ...pptComposeSettings,
    buildPolicy: onFirstUse,
    prepareExecution: onFirstUse,
    finalizeExecution: onFirstUse,
  }],
  hiddenWorkers: [
    { ...slidesRasterWorkerSettings, ...resolveSlidesRasterWorkerPaths({ runtime }), ...workerCodecs },
    { ...brushArtworkWorkerSettings, ...resolveBrushArtworkWorkerPaths(runtime), ...workerCodecs },
  ],
  pluginCli: { prepare: onFirstUse },
};
