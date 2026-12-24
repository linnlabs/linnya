import { onFirstUse, type PluginBackendContribution } from '@plugin/backend/pluginContribution';
import type { DocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import { canvasBackendMetadata, CANVAS_RUNTIME_EFFECT_ID } from './definitions/canvasBackend';
import { canvasDocumentIdentity, CANVAS_DIFF_MODES } from './definitions/canvasDocumentHook';
import { canvasHiddenWorkerSettings } from './definitions/canvasHiddenWorker';
import { CANVAS_IPC_CHANNELS } from './definitions/canvasIpcChannels';
import { resolveCanvasArtifactPaths } from './functions/resolveCanvasArtifactPaths';

const paths = resolveCanvasArtifactPaths();

/** 启动只登记能力。这里直接引用窄定义，避免经 shared 总入口初始化整套正文和请求校验。 */
export const backendPlugin: PluginBackendContribution<DocumentTypeBackendHook> = {
  ...canvasBackendMetadata,
  pluginCli: { prepare: onFirstUse },
  documentTypeHooks: [
    {
      ...canvasDocumentIdentity,
      preview: { getRevision: onFirstUse, render: onFirstUse },
      history: { list: onFirstUse, restore: onFirstUse },
      versionDiff: {
        supportedModes: CANVAS_DIFF_MODES,
        listRetained: onFirstUse,
        resolveAndReadDiffPair: onFirstUse,
      },
      createDocument: onFirstUse,
      writeDocument: onFirstUse,
      readEditorDocument: onFirstUse,
      readVfsContent: onFirstUse,
      readDocument: onFirstUse,
    },
  ],
  hiddenWorkers: [
    {
      ...canvasHiddenWorkerSettings(paths),
      createRequestPayload: onFirstUse,
      parseResponsePayload: onFirstUse,
      parseReadyPayload: onFirstUse,
      createCancelPayload: onFirstUse,
    },
  ],
  skillResourceRoots: [paths.skillResourceRoot],
  ipc: { channels: CANVAS_IPC_CHANNELS, register: onFirstUse },
  runtimeEffects: [{ id: CANVAS_RUNTIME_EFFECT_ID, activate: onFirstUse, deactivate: onFirstUse }],
};
