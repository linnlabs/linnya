import editingCommandStylesheet from './features/editingCommands/ui/SlideEditingCommandBar.css?url';
import type {
  RendererPluginContribution,
} from '@plugin/renderer/pluginContribution';
import { defineAsyncComponent, type Component } from 'vue';
import { onBrowserIdle } from '@linnya/renderer-ui';
import { startPluginPerfSpan } from '@plugin/renderer/perfObservability';
import {
  SLIDES_ACTIVE_DOCUMENT_TYPE,
  SLIDES_DOCUMENT_TYPE,
  SLIDES_PLUGIN_ID,
  SLIDES_PLUGIN_META,
} from '@plugin/slides/shared/pluginMeta';
import { SLIDES_AGENT_ID } from '@plugin/slides/shared/agentIdentity';
import SlidesIcon from './icon/SlidesIcon.vue';
import { slidesFileHandler } from './features/documentRuntime';
import { slidesDocumentActionMenu } from './features/presentationExport';
import {
  registerSlidesRendererPorts,
  unregisterSlidesRendererPorts,
} from './ports/registerSlidesRendererPorts';
import { presentationToolConfigs } from './tool-cards/presentation';
import sourceSelectionPromptPopoverStylesheet from './features/sourceSelection/ui/SourceSelectionPromptPopover.css?url';
import slidesDraftFailureLogStylesheet from './features/documentBuildFailure/ui/SlidesDraftFailureLog.css?url';
import slidesPageStylesheet from './page/SlidesPage.css?url';
import slidesViewStylesheet from './page/SlidesView.css?url';
import deckViewerStylesheet from './ui/deck/DeckViewer.css?url';
import deckNavigatorBarStylesheet from './features/deckNavigator/ui/DeckNavigatorBar.css?url';
import deckFilmstripStylesheet from './features/deckNavigator/ui/DeckFilmstrip.css?url';
import slideGridViewStylesheet from './features/deckNavigator/ui/SlideGridView.css?url';
import slideThumbnailStylesheet from './features/deckNavigator/ui/SlideThumbnail.css?url';
import stageZoomControlsStylesheet from './features/stageZoom/ui/StageZoomControls.css?url';
import slideStageStylesheet from './ui/preview/SlideStage.css?url';
import slidesStatusStateStylesheet from './ui/shared/SlidesStatusState.css?url';
import presentationExportModalStylesheet from './features/presentationExport/ui/PresentationExportModal.css?url';
import presentationActionCardStylesheet from './tool-cards/styles/PresentationActionCard.css?url';
import presentationDirectionCardStylesheet from './tool-cards/styles/PresentationDirectionCard.css?url';
import presentationInspectCardStylesheet from './tool-cards/styles/PresentationInspectCard.css?url';
import pptPlanApprovalCardStylesheet from './tool-cards/styles/PptPlanApprovalCard.css?url';
import slidesShellStylesheet from './styles/index.css?url';
import slidesHistoryPreviewStylesheet from './features/presentationHistory/ui/SlidesHistoryPreview.css?url';
import slidesReadonlyPreviewStylesheet from './features/presentationPreview/ui/PresentationReadonlyPreview.css?url';
import elementPropertyStylesheet from './features/elementProperties/ui/ElementPropertyToolbar.css?url';
import imageEditingStylesheet from './features/imageEditing/ui/ImageEditingControls.css?url';
import manualResizeStylesheet from './features/manualEditing/ui/ManualResizeHandles.css?url';
import inlineTextEditorStylesheet from './features/textEditing/ui/InlineTextEditor.css?url';
import { SLIDES_PERF_BUDGETS } from './observability/slidesPerfBudgets';
import { SLIDES_CONTRIBUTION_FALLBACKS } from './ports/slidesContributionMessages';

export { presentationToolConfigs } from './tool-cards/presentation';
export {
  registerSlidesRendererPorts,
  unregisterSlidesRendererPorts,
} from './ports/registerSlidesRendererPorts';

export const SLIDES_RENDERER_AVAILABLE = true;

// SlidesPage 会拉起 Konva、图表和整套文稿交互状态。contribution 入口只声明能力，
// 进入含文稿的项目时可在空闲帧加载，页面挂载仍由打开动作触发。
const slidesPageModules = import.meta.glob<{ default: Component; prepareSlideStage: () => void }>('./page/SlidesPage.vue');
async function loadSlidesPageModule() {
  const loadSlidesPage = slidesPageModules['./page/SlidesPage.vue'];
  if (!loadSlidesPage) {
    throw new Error('[slides-renderer] SlidesPage chunk 未注册');
  }
  return loadSlidesPage();
}
let needsStagePreparation = true;
const SlidesPage = defineAsyncComponent(async () => {
  // 前台已经要创建真实舞台，随后到达的空闲回调无需重复建一次。
  needsStagePreparation = false;
  return (await loadSlidesPageModule()).default;
});

async function prepareSlidesSurface(signal: AbortSignal): Promise<void> {
  const span = startPluginPerfSpan(SLIDES_PLUGIN_ID, 'prepare-surface');
  try {
    const page = await loadSlidesPageModule();
    if (signal.aborted || !needsStagePreparation) {
      span.cancel();
      return;
    }
    // 模块下载和求值结束时可能已经开始处理新输入，等新的空闲时机再触发原生绘图初始化。
    await new Promise<void>(resolve => {
      const cancelIdle = onBrowserIdle(finish);
      function finish() {
        cancelIdle();
        signal.removeEventListener('abort', finish);
        resolve();
      }
      signal.addEventListener('abort', finish, { once: true });
    });
    if (signal.aborted || !needsStagePreparation) {
      span.cancel();
      return;
    }
    page.prepareSlideStage();
    needsStagePreparation = false;
    span.end({ status: 'completed' });
  } catch (error) {
    span.cancel();
    throw error;
  }
}

const slidesStylesheets = [
  editingCommandStylesheet,
  inlineTextEditorStylesheet,
  manualResizeStylesheet,
  elementPropertyStylesheet,
  imageEditingStylesheet,
  slidesReadonlyPreviewStylesheet,
  slidesHistoryPreviewStylesheet,
  slidesShellStylesheet,
  slidesDraftFailureLogStylesheet,
  sourceSelectionPromptPopoverStylesheet,
  slidesPageStylesheet,
  slidesViewStylesheet,
  deckViewerStylesheet,
  deckNavigatorBarStylesheet,
  deckFilmstripStylesheet,
  slideGridViewStylesheet,
  slideThumbnailStylesheet,
  stageZoomControlsStylesheet,
  slideStageStylesheet,
  slidesStatusStateStylesheet,
  presentationExportModalStylesheet,
  presentationActionCardStylesheet,
  presentationDirectionCardStylesheet,
  presentationInspectCardStylesheet,
  pptPlanApprovalCardStylesheet,
] as const;

function contributionText(key: keyof typeof SLIDES_CONTRIBUTION_FALLBACKS) {
  return { key, fallback: SLIDES_CONTRIBUTION_FALLBACKS[key] };
}
const documentLabelText = contributionText('slides.contribution.documentLabel');
const createLabelText = contributionText('slides.contribution.createLabel');
const defaultNameText = contributionText('slides.contribution.defaultName');
const agentChoiceAriaText = contributionText('slides.contribution.agentChoiceAria');

export const slidesRendererPlugin: RendererPluginContribution = {
  meta: SLIDES_PLUGIN_META,
  performanceBudgets: SLIDES_PERF_BUDGETS,
  stylesheets: slidesStylesheets,
  activate: registerSlidesRendererPorts,
  deactivate: unregisterSlidesRendererPorts,
  documentTypes: [
    {
      pluginId: SLIDES_PLUGIN_ID,
      nodeType: SLIDES_DOCUMENT_TYPE,
      activeDocumentType: SLIDES_ACTIVE_DOCUMENT_TYPE,
      fileSessionType: SLIDES_ACTIVE_DOCUMENT_TYPE,
      fileHandler: slidesFileHandler,
      createRequestType: SLIDES_DOCUMENT_TYPE,
      createBackend: 'plugin-document',
      createHandlerId: 'slides.document-create',
      surfaceComponent: SlidesPage,
      prepareSurface: prepareSlidesSurface,
      readonlyPreviewComponent: defineAsyncComponent(() => import('./features/presentationPreview/ui/SlidesDocumentPreview.vue')),
      historyPreviewComponent: defineAsyncComponent(() => import('./features/presentationHistory/ui/SlidesHistoryPreview.vue')),
      shellClass: 'for-slides',
      label: documentLabelText.fallback,
      labelText: documentLabelText,
      createLabel: createLabelText.fallback,
      createLabelText,
      defaultName: defaultNameText.fallback,
      defaultNameText,
      iconComponent: SlidesIcon,
      iconClass: 'presentation-icon',
      createPriority: 40,
      entityReferences: [
        {
          kind: 'deck',
          uriPattern: 'linnya://slides/{documentId}',
          description: 'Slides 演示文稿本体，可作为跨插件引用的根实体。',
        },
        {
          kind: 'slide',
          uriPattern: 'linnya://slides/{documentId}#slide/{slideId}',
          description: '单页幻灯片实体，用于跳转、引用和后续插件协作。',
        },
      ],
    },
  ],
  conversationAgentChoices: [
    {
      id: 'ppt',
      agentId: SLIDES_AGENT_ID,
      menuText: documentLabelText.fallback,
      pillText: documentLabelText.fallback,
      ariaLabel: agentChoiceAriaText.fallback,
      menuLocalizedText: documentLabelText,
      pillLocalizedText: documentLabelText,
      ariaLocalizedText: agentChoiceAriaText,
      iconComponent: SlidesIcon,
    },
  ],
  toolCards: presentationToolConfigs,
  documentActionMenus: [slidesDocumentActionMenu],
};

export const rendererPlugin = slidesRendererPlugin;

export default slidesRendererPlugin;
