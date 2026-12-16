import { isRecord } from '@linnya/foundation';
import {
  rendererUiPluginRuntimeEntries,
} from '../../../../../scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs';

import type { RendererPluginContribution } from '../types';
import type { describeRendererPluginRegistryForDiagnostics } from '../registry';
import { isRendererPluginContribution } from '../functions/readRendererPluginContribution';
import type { RendererPluginEntry } from '../definitions/runtimeRendererPluginEntry';
import type {
  RendererPluginContributionDiagnostics,
  RendererPluginEntryDiagnostics,
  RendererPluginLoadPhase,
  RendererPluginModuleExportDiagnostics,
  RuntimeRendererPluginLoaderDiagnostics,
} from '../definitions/rendererPluginLoaderDiagnostics';

export const rendererPluginLoaderLogPrefix = '[renderer-plugin-loader]';
const requiredPluginSdkHostModuleIds = [
  '@plugin/renderer/aiInvocationPort',
  '@plugin/renderer/composerCommandPort',
  '@plugin/renderer/conversationSubrunInvocationPort',
  '@plugin/renderer/documentMutationPort',
  '@plugin/renderer/documentReferences',
  '@plugin/renderer/pluginRuntime',
  '@plugin/renderer/documentPreview',
  '@plugin/renderer/documentReferenceRuntimePort',
  '@plugin/renderer/exportArtifact',
  '@plugin/renderer/imageAssetSource',
  '@plugin/renderer/interactiveTool',
  '@plugin/renderer/pageContextProvider',
  '@plugin/renderer/pluginDocumentCreationPort',
  '@plugin/renderer/pluginIpcClient',
  '@plugin/renderer/pluginPushClient',
  '@plugin/renderer/pluginMultipartUpload',
  '@plugin/renderer/modelConfiguration',
  '@plugin/renderer/refId',
  '@plugin/renderer/referenceLinkUi',
  '@plugin/renderer/settingsContribution',
  '@plugin/renderer/embeddedMarkdownEditor',
  '@plugin/renderer/structuredContextRequirementPort',
  '@plugin/renderer/executionPresentation',
  '@plugin/renderer/subrunToolUi',
  '@plugin/renderer/textMeasurement',
  '@plugin/renderer/toolRefreshPort',
  '@plugin/renderer/localFileLinks',
  '@plugin/renderer/workspaceNavigation',
  '@plugin/renderer/workspaceRuntime',
  '@plugin/renderer/windowPaste',
] as const;
const requiredHostModuleIds: readonly string[] = [
  ...requiredPluginSdkHostModuleIds,
  ...rendererUiPluginRuntimeEntries.map((entry) => entry.hostModuleKey).filter(
    (moduleKey): moduleKey is string => moduleKey !== null,
  ),
];

let latestRendererPluginLoaderDiagnostics: RuntimeRendererPluginLoaderDiagnostics = {
  runId: 0,
  status: 'idle',
  startedAt: null,
  completedAt: null,
  hostModules: null,
  registryBeforeEntriesApi: null,
  entries: [],
  registryAfterSync: null,
  sync: null,
  error: null,
};

declare global {
  // 中文说明：文档打开守卫和 registry 不能反向 import loader，否则会形成环依赖。
  // 这里把最近一次 loader 诊断发布到全局只用于调试日志，不参与业务判断。
  var __LINNYA_RENDERER_PLUGIN_LOADER_DIAGNOSTICS__: RuntimeRendererPluginLoaderDiagnostics | undefined;
}

type RuntimeRendererPluginLoaderDiagnosticsListener = (
  diagnostics: RuntimeRendererPluginLoaderDiagnostics,
) => void;

const rendererPluginLoaderDiagnosticsListeners = new Set<RuntimeRendererPluginLoaderDiagnosticsListener>();

export function publishRendererPluginLoaderDiagnostics(): void {
  globalThis.__LINNYA_RENDERER_PLUGIN_LOADER_DIAGNOSTICS__ = latestRendererPluginLoaderDiagnostics;
  const snapshot = latestRendererPluginLoaderDiagnostics;
  for (const listener of rendererPluginLoaderDiagnosticsListeners) {
    try {
      listener(snapshot);
    } catch (error) {
      console.error(`${rendererPluginLoaderLogPrefix} diagnostics-listener-failed`, error);
    }
  }
}

/** 订阅 loader 诊断快照，供 App 层投影加载失败提示；监听方异常不影响同步本身。 */
export function subscribeRuntimeRendererPluginLoaderDiagnostics(
  listener: RuntimeRendererPluginLoaderDiagnosticsListener,
): () => void {
  rendererPluginLoaderDiagnosticsListeners.add(listener);
  return () => {
    rendererPluginLoaderDiagnosticsListeners.delete(listener);
  };
}

export function getRuntimeRendererPluginLoaderDiagnostics(): RuntimeRendererPluginLoaderDiagnostics {
  return latestRendererPluginLoaderDiagnostics;
}

export function setRendererPluginLoaderDiagnostics(
  diagnostics: RuntimeRendererPluginLoaderDiagnostics,
): void {
  latestRendererPluginLoaderDiagnostics = diagnostics;
}

export function describeRendererPluginEntry(entry: RendererPluginEntry): RendererPluginEntryDiagnostics {
  return {
    pluginId: entry.pluginId,
    version: entry.version,
    rendererUiRange: entry.rendererUiRange,
    entryUrl: entry.entryUrl,
    cssUrls: entry.cssUrls,
    cssCount: entry.cssUrls.length,
    sourceKind: entry.sourceKind ?? null,
    pluginDir: entry.pluginDir ?? null,
    entryPath: entry.entryPath ?? null,
  };
}

export function summarizeRendererPluginEntry(entry: RendererPluginEntryDiagnostics): Record<string, unknown> {
  return {
    pluginId: entry.pluginId,
    version: entry.version,
    rendererUiRange: entry.rendererUiRange,
    sourceKind: entry.sourceKind,
    entryUrl: entry.entryUrl,
    cssCount: entry.cssCount,
    pluginDir: entry.pluginDir,
    entryPath: entry.entryPath,
  };
}

export function describeUnknownRendererEntriesResult(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return {
      resultType: typeof value,
      isArray: Array.isArray(value),
    };
  }

  const data = value.data;
  return {
    resultType: 'object',
    keys: Object.keys(value).sort(),
    success: value.success,
    error: value.error,
    dataType: Array.isArray(data) ? 'array' : typeof data,
    dataLength: Array.isArray(data) ? data.length : undefined,
  };
}

export function describeRendererPluginModuleExports(moduleExports: unknown): RendererPluginModuleExportDiagnostics {
  if (!isRecord(moduleExports)) {
    return {
      exportType: typeof moduleExports,
      exportKeys: [],
      hasRendererPlugin: false,
      hasDefault: false,
      rendererPluginLooksLikeContribution: false,
      defaultLooksLikeContribution: false,
    };
  }

  return {
    exportType: 'object',
    exportKeys: Object.keys(moduleExports).sort(),
    hasRendererPlugin: moduleExports.rendererPlugin !== undefined,
    hasDefault: moduleExports.default !== undefined,
    rendererPluginLooksLikeContribution: isRendererPluginContribution(moduleExports.rendererPlugin),
    defaultLooksLikeContribution: isRendererPluginContribution(moduleExports.default),
  };
}

export function describeRendererPluginContribution(
  contribution: RendererPluginContribution,
): RendererPluginContributionDiagnostics {
  return {
    meta: {
      id: contribution.meta.id,
      name: contribution.meta.name,
      version: contribution.meta.version,
      builtin: contribution.meta.builtin,
    },
    documentTypes: (contribution.documentTypes ?? []).map((documentType) => ({
      nodeType: documentType.nodeType,
      activeDocumentType: documentType.activeDocumentType,
      fileSessionType: documentType.fileSessionType,
      createRequestType: documentType.createRequestType,
      label: documentType.label,
    })),
    toolCards: Object.keys(contribution.toolCards ?? {}).sort(),
    documentActionMenus: (contribution.documentActionMenus ?? [])
      .map((item) => item.activeDocumentType)
      .sort(),
    documentRuntimeLoaders: (contribution.documentRuntimeLoaders ?? [])
      .map((item) => item.activeDocumentType)
      .sort(),
    conversationAgentChoices: (contribution.conversationAgentChoices ?? [])
      .map((item) => item.id)
      .sort(),
    conversationInput: contribution.conversationInput
      ? {
          referenceKinds: contribution.conversationInput.referenceKinds
            .map(kind => kind.kind)
            .sort(),
          referenceProviders: contribution.conversationInput.referenceProviders
            .map(provider => provider.id)
            .sort(),
          accessories: (contribution.conversationInput.accessories ?? [])
            .map(accessory => accessory.id)
            .sort(),
        }
      : null,
    subrunWorkers: (contribution.subrunWorkers ?? []).map(worker => worker.id).sort(),
    stylesheets: contribution.stylesheets ?? [],
  };
}

export function describeRendererPluginHostModules(): Record<string, unknown> {
  const hostModules = window.__LINNYA_RENDERER_PLUGIN_HOST_MODULES__;
  if (!hostModules) {
    return {
      installed: false,
      hasVue: false,
      hasPinia: false,
      moduleCount: 0,
      moduleKeys: [],
      missingRequiredModules: requiredHostModuleIds,
    };
  }

  const moduleKeys = Object.keys(hostModules.modules).sort();
  const moduleKeySet = new Set(moduleKeys);
  return {
    installed: true,
    hasVue: !!hostModules.vue,
    hasPinia: !!hostModules.pinia,
    moduleCount: moduleKeys.length,
    moduleKeys,
    missingRequiredModules: requiredHostModuleIds.filter((moduleId) => !moduleKeySet.has(moduleId)),
  };
}

export function describeRendererPluginError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }
  return {
    name: typeof error,
    message: String(error),
  };
}

export function summarizeRendererPluginError(error: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!error) return null;
  return {
    name: error.name ?? null,
    message: error.message ?? null,
  };
}

export function summarizeRendererRegistry(
  registry: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>,
): Record<string, unknown> {
  return {
    registeredPluginIds: registry.registeredPluginIds,
    activePluginIds: registry.activePluginIds,
    documentTypes: registry.documentTypes.map((documentType) => ({
      pluginId: documentType.pluginId,
      nodeType: documentType.nodeType,
      activeDocumentType: documentType.activeDocumentType,
    })),
    conversationInputs: registry.conversationInputs,
  };
}

export function hasPluginInRegistrySnapshot(
  snapshot: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>,
  pluginId: string,
): boolean {
  return snapshot.registeredPluginIds.includes(pluginId);
}

export function hasActivePluginInRegistrySnapshot(
  snapshot: ReturnType<typeof describeRendererPluginRegistryForDiagnostics>,
  pluginId: string,
): boolean {
  return snapshot.activePluginIds.includes(pluginId);
}

export function logRendererPluginLoadStep(
  phase: RendererPluginLoadPhase,
  entry: RendererPluginEntry,
  details: Record<string, unknown> = {},
): void {
  console.info(`${rendererPluginLoaderLogPrefix} ${phase}`, {
    entry: describeRendererPluginEntry(entry),
    ...details,
  });
}
