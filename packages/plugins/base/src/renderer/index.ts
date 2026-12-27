import { defineAsyncComponent } from 'vue';
import agentReviewStyles from './features/agentReview/styles/agentReview.css?url';
import csvStyles from './features/csv/csvTransfer.css?url';
import managementStyles from './features/projectManagement/management.css?url';
import { managementContribution } from './features/projectManagement/contribution';
import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import MultitableIcon from './icon/MultitableIcon.vue';
import type { RendererPluginContribution } from '@plugin/renderer/pluginContribution';
import { baseFileType, basePluginMeta } from '../shared/manifest/basePlugin';
import baseGridStyles from './features/grid/styles/baseGrid.css?url';
import ingestPanelStyles from './features/ingest/styles/baseIngestPanel.css?url';
import detailStyles from './features/recordDetail/styles/baseRecordDetail.css?url';
import fileLinkStyles from './features/fileLinks/styles/fileLinks.css?url';
import boardStyles from './features/board/styles/baseBoard.css?url';
import galleryStyles from './features/gallery/styles/baseGallery.css?url';
import viewTabsStyles from './features/viewTabs/styles/baseViewTabs.css?url';
import baseTableStyles from './features/baseDocument/baseTable.css?url';
import { baseFileHandler, loadDocumentComponents } from './features/baseDocument/fileHandler';
import { baseMessages, baseText } from './features/localization/messages';
import { BASE_PERF_BUDGETS } from './observability/basePerfBudgets';

// 公开组件与整页共用异步入口，避免具名导出把网格和卡片拉回注册阶段。
export const BaseBoardView = defineAsyncComponent(
  async () => (await loadDocumentComponents()).BaseBoardView
);
export const BaseGalleryView = defineAsyncComponent(
  async () => (await loadDocumentComponents()).BaseGalleryView
);
export const BaseViewTabs = defineAsyncComponent(
  async () => (await loadDocumentComponents()).BaseViewTabs
);
export { boardStyles, galleryStyles, viewTabsStyles };

const { nodeType, label } = baseFileType;
const createLabelText = baseText('base.document.create');
const defaultNameText = baseText('base.document.untitled');
export const rendererPlugin: RendererPluginContribution = {
  meta: basePluginMeta,
  performanceBudgets: BASE_PERF_BUDGETS,
  projectOverviewPage: managementContribution,
  stylesheets: [
    managementStyles,
    csvStyles,
    baseTableStyles,
    agentReviewStyles,
    baseGridStyles,
    ingestPanelStyles,
    fileLinkStyles,
    detailStyles,
    boardStyles,
    galleryStyles,
    viewTabsStyles,
  ],
  activate() {
    registerMessageCatalogs(baseMessages);
  },
  deactivate() {
    unregisterMessageCatalogOwner(baseMessages.owner);
  },
  documentTypes: [
    {
      pluginId: basePluginMeta.id,
      nodeType,
      activeDocumentType: nodeType,
      fileSessionType: nodeType,
      createRequestType: nodeType,
      createBackend: 'workspace-document',
      fileHandler: baseFileHandler,
      deferSurfaceUntilOpen: true,
      surfaceComponent: defineAsyncComponent(
        async () => (await loadDocumentComponents()).BaseDocumentPage
      ),
      // 项目树里出现表格时，沿用宿主的空闲准备队列。这里只加载代码，不打开文件会话。
      async prepareSurface(signal) {
        if (signal.aborted) return;
        await loadDocumentComponents();
      },
      label,
      labelText: baseText('base.document.label'),
      createLabel: createLabelText.fallback,
      createLabelText,
      defaultName: defaultNameText.fallback,
      defaultNameText,
      iconComponent: MultitableIcon,
      iconClass: 'base-table-icon',
      createPriority: 26,
      entityReferences: [
        { kind: 'document', uriPattern: 'linnya://base/{documentId}', description: '多维表格文档' },
      ],
    },
  ],
};

export { createBaseRendererRowSource } from './features/rowWindowTransport';
export { createProjectTable } from './features/baseDocument/createProjectTable';
