import agentReviewStyles from './features/agentReview/styles/agentReview.css?url';
import csvStyles from './features/csv/csvTransfer.css?url';
import managementStyles from './features/projectManagement/management.css?url';
import { managementContribution } from './features/projectManagement/contribution';
import { registerMessageCatalogs } from '@app/localization';
import MultitableIcon from './icon/MultitableIcon.vue';
import type { RendererPluginContribution } from '@plugin/renderer/pluginContribution';
import { baseFileType, basePluginMeta } from '../shared/manifest/basePlugin';
import BaseDocumentPage from './features/baseDocument/BaseDocumentPage.vue';
import baseGridStyles from './features/grid/styles/baseGrid.css?url';
import detailStyles from './features/recordDetail/styles/baseRecordDetail.css?url';
import fileLinkStyles from './features/fileLinks/styles/fileLinks.css?url';
export { BaseBoardView } from './features/board';
export { BaseGalleryView } from './features/gallery';
import boardStyles from './features/board/styles/baseBoard.css?url';
import galleryStyles from './features/gallery/styles/baseGallery.css?url';
export { BaseViewTabs } from './features/viewTabs';
import viewTabsStyles from './features/viewTabs/styles/baseViewTabs.css?url';
export { boardStyles, galleryStyles, viewTabsStyles };
import baseTableStyles from './features/baseDocument/baseTable.css?url';
import { baseFileHandler } from './features/baseDocument/fileHandler';
import { baseMessages, baseText } from './features/localization/messages';
import { BASE_PERF_BUDGETS } from './observability/basePerfBudgets';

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
    fileLinkStyles,
    detailStyles,
    boardStyles,
    galleryStyles,
    viewTabsStyles,
  ],
  activate() {
    registerMessageCatalogs(baseMessages);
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
      surfaceComponent: BaseDocumentPage,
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
