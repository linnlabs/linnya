import { defineAsyncComponent, type Component } from 'vue';
import type { RendererPluginContribution } from '@plugin/renderer/pluginContribution';
import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import {
  registerSettingsContribution,
  unregisterSettingsContribution,
} from '@plugin/renderer/settingsContribution';
import { startPluginPerfSpan } from '@plugin/renderer/perfObservability';
import { canvasPluginMeta, CANVAS_PLUGIN_ID, CANVAS_DOCUMENT_TYPE } from '@plugin/canvas/shared';
import { setCanvasSurfaceRetention } from './kernel/canvasSurfaceRetention';
import CanvasIcon from './icon/CanvasIcon.vue';
import { canvasFileHandler, readCanvasHistorySession } from './features/canvasDocument';
import {
  createCanvasSelectionReferenceKind,
  clearCanvasReferenceFocus,
} from './features/conversationSelection';
import { createCanvasSelectionReferencePort } from './adapters/createCanvasSelectionReferencePort';
import { persistCanvasPreferences, CanvasSettingsPage } from './features/materialSetting';
import { CANVAS_MESSAGE_CATALOG } from './features/localization';
import canvasStyles from './styles/canvas.css?url';
import documentPreviewStyles from '@linnya/document-preview/style.css?url';
import cardInkStyles from './features/cardRendering/styles/canvasCardInk.css?url';
import cardMediaStyles from './features/cardRendering/styles/canvasMediaContent.css?url';
import { clearCanvasDisplayImageCache } from './features/cardRendering/content';
import canvasAgentReviewStyles from './features/agentReview/styles/agentReview.css?url';
import canvasChromeStyles from './features/canvasChrome/styles/canvasChrome.css?url';
import shortcutPanelStyles from './features/accessibility/styles/canvasShortcutPanel.css?url';
import minimapStyles from './features/minimap/styles/canvasMinimap.css?url';
import treeDropStyles from './features/cardCreation/styles/canvasTreeDrop.css?url';
import conversionStyles from './features/documentConversion/styles/canvasDocumentConversion.css?url';
import { CANVAS_PERF_BUDGETS } from './observability/canvasPerfBudgets';

const CANVAS_SETTINGS_ID = `${CANVAS_PLUGIN_ID}:settings`;
let stopPreferences: (() => void) | null = null;
const modules = import.meta.glob<{
  default: Component;
  prepareCanvasApplication: (signal: AbortSignal) => Promise<void>;
}>('./page/CanvasView.vue');
async function loadCanvasPage() {
  const load = modules['./page/CanvasView.vue'];
  if (!load) throw new Error('Canvas surface chunk is not registered');
  return load();
}
const canvasSurface = {
  setSurfaceRetention: setCanvasSurfaceRetention,
  surfaceComponent: defineAsyncComponent(async () => (await loadCanvasPage()).default),
  async prepareSurface(signal: AbortSignal) {
    const span = startPluginPerfSpan(CANVAS_PLUGIN_ID, 'prepare-surface');
    try {
      const page = await loadCanvasPage();
      if (signal.aborted) {
        span.cancel();
        return;
      }
      await page.prepareCanvasApplication(signal);
      if (signal.aborted) {
        span.cancel();
        return;
      }
      span.end({ status: 'completed' });
    } catch (error) {
      span.cancel();
      throw error;
    }
  },
};
export const rendererPlugin: RendererPluginContribution = {
  meta: canvasPluginMeta,
  performanceBudgets: CANVAS_PERF_BUDGETS,
  stylesheets: [
    documentPreviewStyles,
    canvasStyles,
    cardInkStyles,
    cardMediaStyles,
    canvasAgentReviewStyles,
    canvasChromeStyles,
    shortcutPanelStyles,
    minimapStyles,
    treeDropStyles,
    conversionStyles,
  ],
  conversationInput: {
    referenceKinds: [createCanvasSelectionReferenceKind(createCanvasSelectionReferencePort())],
    referenceProviders: [],
  },
  activate() {
    setCanvasSurfaceRetention(true);
    registerMessageCatalogs(CANVAS_MESSAGE_CATALOG);
    stopPreferences = persistCanvasPreferences();
    // 画布的偏好只影响画布，放在“文档与插件”里自成一页，不混进全局外观。
    registerSettingsContribution({
      id: CANVAS_SETTINGS_ID,
      title: '画布',
      titleMessageKey: 'canvas.settings.title',
      group: 'document-types',
      order: 40,
      component: CanvasSettingsPage,
    });
  },
  deactivate() {
    setCanvasSurfaceRetention(false);
    clearCanvasReferenceFocus();
    clearCanvasDisplayImageCache();
    stopPreferences?.();
    stopPreferences = null;
    unregisterSettingsContribution(CANVAS_SETTINGS_ID);
    unregisterMessageCatalogOwner(CANVAS_MESSAGE_CATALOG.owner);
  },
  documentTypes: [
    {
      pluginId: CANVAS_PLUGIN_ID,
      nodeType: CANVAS_DOCUMENT_TYPE,
      activeDocumentType: CANVAS_DOCUMENT_TYPE,
      fileSessionType: CANVAS_DOCUMENT_TYPE,
      createRequestType: CANVAS_DOCUMENT_TYPE,
      createBackend: 'workspace-document',
      ...canvasSurface,
      historyPreviewComponent: defineAsyncComponent(() => import('./page/CanvasHistoryView.vue')),
      historyClientSessionId: readCanvasHistorySession,
      deferSurfaceUntilOpen: true,
      fileHandler: canvasFileHandler,
      shellClass: 'for-canvas',
      label: '画布',
      createLabel: '新建画布',
      defaultName: '未命名画布',
      labelText: { key: 'canvas.plugin.label', fallback: '画布' },
      createLabelText: { key: 'canvas.plugin.createLabel', fallback: '新建画布' },
      defaultNameText: { key: 'canvas.plugin.defaultName', fallback: '未命名画布' },
      iconComponent: CanvasIcon,
      iconClass: 'canvas-icon',
      createPriority: 25,
      entityReferences: [
        {
          kind: 'document',
          uriPattern: 'linnya://canvas/{documentId}',
          description: '自由画布文档',
        },
      ],
    },
  ],
};
