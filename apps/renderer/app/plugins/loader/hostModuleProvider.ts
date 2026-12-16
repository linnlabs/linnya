import * as pinia from 'pinia';
import * as vue from 'vue';

import * as rendererUi from '@linnya/renderer-ui';
import * as rendererUiIcons from '@linnya/renderer-ui/icons';
import * as rendererUiLocalization from '@linnya/renderer-ui/localization';
import * as rendererUiScroll from '@linnya/renderer-ui/scroll';
import * as rendererUiTheme from '@linnya/renderer-ui/theme';
import * as rendererUiVersion from '@linnya/renderer-ui/version';
import {
  rendererUiPluginRuntimeEntries,
} from '../../../../../scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs';

import * as appLocalization from '@app/localization';
import { readPendingProjectFileNodeType } from '@/app/layout/orchestration/projectFileNavigationIntent';
import * as aiInvocationPort from '@plugin/renderer/aiInvocationPort';
import * as composerCommandPort from '@plugin/renderer/composerCommandPort';
import * as conversationSubrunInvocationPort from '@plugin/renderer/conversationSubrunInvocationPort';
import * as documentReferences from '@plugin/renderer/documentReferences';
import * as pluginRuntime from '@plugin/renderer/pluginRuntime';
import * as documentPreview from '@plugin/renderer/documentPreview';
import * as documentMutationPort from '@plugin/renderer/documentMutationPort';
import * as documentReferenceRuntimePort from '@plugin/renderer/documentReferenceRuntimePort';
import * as exportArtifact from '@plugin/renderer/exportArtifact';
import * as imageAssetSource from '@plugin/renderer/imageAssetSource';
import * as interactiveTool from '@plugin/renderer/interactiveTool';
import * as pageContextProvider from '@plugin/renderer/pageContextProvider';
import * as perfObservability from '@plugin/renderer/perfObservability';
import * as pluginDocumentCreationPort from '@plugin/renderer/pluginDocumentCreationPort';
import * as pluginIpcClient from '@plugin/renderer/pluginIpcClient';
import * as pluginPushClient from '@plugin/renderer/pluginPushClient';
import { uploadRendererPluginMultipart } from '@plugin/renderer/pluginMultipartUpload';
import {
  readGenerationAvailability, readPurposeModelId, readAuxiliaryModelId, readModelDisplayName,
  subscribeModelConfigurationChanges, openModelConfiguration, openEmbeddingModelRegistration,
  registerEmbeddingIndexChangeImpactPort,
} from '@plugin/renderer/modelConfiguration';
import * as refId from '@plugin/renderer/refId';
import * as settingsContribution from '@plugin/renderer/settingsContribution';
import * as executionPresentation from '@plugin/renderer/executionPresentation';
import * as textMeasurement from '@plugin/renderer/textMeasurement';
import * as structuredContextRequirementPort from '@plugin/renderer/structuredContextRequirementPort';
import * as toolRefreshPort from '@plugin/renderer/toolRefreshPort';
import * as localFileLinks from '@plugin/renderer/localFileLinks';
import * as workspaceNavigation from '@plugin/renderer/workspaceNavigation';
import * as workspaceRuntime from '@plugin/renderer/workspaceRuntime';
import * as windowPaste from '@plugin/renderer/windowPaste';

const hostModuleGlobalKey = '__LINNYA_RENDERER_PLUGIN_HOST_MODULES__';
const loadEmbeddedMarkdownEditor = () => import('@plugin/renderer/embeddedMarkdownEditor');

interface RendererPluginHostModules {
  readonly vue: typeof vue;
  readonly pinia: typeof pinia;
  readonly modules: Readonly<Record<string, unknown>>;
}

declare global {
  interface Window {
    __LINNYA_RENDERER_PLUGIN_HOST_MODULES__?: RendererPluginHostModules;
  }
}

const rendererUiModulesByEntryId = Object.freeze({
  root: rendererUi,
  icons: rendererUiIcons,
  localization: rendererUiLocalization,
  scroll: rendererUiScroll,
  theme: rendererUiTheme,
  version: rendererUiVersion,
});

function createRendererUiHostModules(): Readonly<Record<string, unknown>> {
  return Object.fromEntries(rendererUiPluginRuntimeEntries.map((entry) => {
    if (!entry.id || !entry.hostModuleKey) {
      throw new Error(`Renderer UI runtime entry 缺少 provider 字段: ${entry.specifier}`);
    }
    return [entry.hostModuleKey, rendererUiModulesByEntryId[entry.id]];
  }));
}

export function installRendererPluginHostModules(): void {
  const modules: RendererPluginHostModules = {
    vue,
    pinia,
    modules: {
      '@app/localization': appLocalization,
      '@plugin/renderer/aiInvocationPort': aiInvocationPort,
      '@plugin/renderer/composerCommandPort': composerCommandPort,
      '@plugin/renderer/conversationSubrunInvocationPort': conversationSubrunInvocationPort,
      '@plugin/renderer/documentReferences': documentReferences,
      '@plugin/renderer/pluginRuntime': pluginRuntime,
      '@plugin/renderer/documentPreview': documentPreview,
      '@plugin/renderer/documentMutationPort': documentMutationPort,
      '@plugin/renderer/documentReferenceRuntimePort': documentReferenceRuntimePort,
      // 由协议模块在插件页面首次导入时等待实现，插件拿到的仍是同步编辑器和原始组件。
      '@plugin/renderer/embeddedMarkdownEditor': loadEmbeddedMarkdownEditor,
      '@plugin/renderer/referenceLinkUi': () => import('@plugin/renderer/referenceLinkUi'),
      '@plugin/renderer/subrunToolUi': () => import('@plugin/renderer/subrunToolUi'),
      '@plugin/renderer/exportArtifact': exportArtifact,
      '@plugin/renderer/imageAssetSource': imageAssetSource,
      '@plugin/renderer/interactiveTool': interactiveTool,
      '@plugin/renderer/pageContextProvider': pageContextProvider,
      '@plugin/renderer/perfObservability': perfObservability,
      '@plugin/renderer/pluginDocumentCreationPort': pluginDocumentCreationPort,
      '@plugin/renderer/pluginIpcClient': pluginIpcClient,
      '@plugin/renderer/pluginPushClient': pluginPushClient,
      '@plugin/renderer/pluginMultipartUpload': { uploadRendererPluginMultipart },
      '@plugin/renderer/modelConfiguration': {
        readGenerationAvailability, readPurposeModelId, readAuxiliaryModelId, readModelDisplayName,
        subscribeModelConfigurationChanges, openModelConfiguration, openEmbeddingModelRegistration,
        registerEmbeddingIndexChangeImpactPort,
      },
      '@plugin/renderer/refId': refId,
      '@plugin/renderer/settingsContribution': settingsContribution,
      '@plugin/renderer/executionPresentation': executionPresentation,
      '@plugin/renderer/textMeasurement': textMeasurement,
      '@plugin/renderer/structuredContextRequirementPort': structuredContextRequirementPort,
      '@plugin/renderer/toolRefreshPort': toolRefreshPort,
      '@plugin/renderer/localFileLinks': localFileLinks,
      '@plugin/renderer/workspaceNavigation': workspaceNavigation,
      '@plugin/renderer/workspaceRuntime': workspaceRuntime,
      '@plugin/renderer/windowPaste': windowPaste,
      ...createRendererUiHostModules(),
    },
  };

  window[hostModuleGlobalKey] = modules;

  // 插件页面的静态导入会等待编辑器实现。只在已有文件等待打开时并行预热，避免与对话首屏争用。
  if (readPendingProjectFileNodeType()) {
    void loadEmbeddedMarkdownEditor().catch((error: unknown) => {
      console.warn('[renderer-plugin-loader] embedded editor preload failed', error);
    });
  }
}
