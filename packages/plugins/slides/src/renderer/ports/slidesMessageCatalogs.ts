import type { MessageCatalogContribution } from '@app/localization';
import { DOCUMENT_BUILD_FAILURE_MESSAGES } from '../features/documentBuildFailure';
import { DOCUMENT_RUNTIME_MESSAGES } from '../features/documentRuntime/definitions/documentRuntimeMessages';
import { DECK_NAVIGATOR_MESSAGE_CATALOG } from '../features/deckNavigator/definitions/deckNavigatorMessageCatalog';
import { EDITING_COMMAND_MESSAGE_CATALOG } from '../features/editingCommands';
import { ELEMENT_AI_EDIT_MESSAGES } from '../features/elementAiEdit/definitions/elementAiEditMessages';
import { INSERTION_MESSAGE_CATALOG } from '../features/elementInsertion';
import { ELEMENT_PROPERTY_MESSAGE_CATALOG } from '../features/elementProperties';
import { IMAGE_EDITING_MESSAGE_CATALOG } from '../features/imageEditing';
import { MANUAL_EDITING_MESSAGE_CATALOG } from '../features/manualEditing/ui';
import { PRESENTATION_EXPORT_MESSAGES } from '../features/presentationExport/definitions/presentationExportMessages';
import { SLIDES_HISTORY_MESSAGES } from '../features/presentationHistory/definitions/historyMessages';
import { SLIDES_PREVIEW_MESSAGES } from '../features/presentationPreview/definitions/previewMessages';
import { SLIDES_PREVIEW_MESSAGE_CATALOG } from '../features/previewRenderState/definitions/slidesPreviewMessageCatalog';
import { SOURCE_SELECTION_MESSAGES } from '../features/sourceSelection/definitions/sourceSelectionMessages';
import { STAGE_ZOOM_MESSAGE_CATALOG } from '../features/stageZoom/definitions/stageZoomMessageCatalog';
import { SLIDES_TOOL_CARD_MESSAGE_CATALOG } from '../tool-cards/definitions/slidesToolCardMessageCatalog';
import { SLIDES_BACKEND_FAILURE_MESSAGES } from '../shared/backendFailureMessages';
import { SLIDES_CONTRIBUTION_MESSAGES } from './slidesContributionMessages';

/** 插件激活时注册的全部文案表；新增一张表必须加到这里，并使用全局唯一的 owner。 */
export const SLIDES_MESSAGE_CATALOGS: readonly MessageCatalogContribution[] = [
  SLIDES_CONTRIBUTION_MESSAGES,
  SLIDES_TOOL_CARD_MESSAGE_CATALOG,
  SLIDES_PREVIEW_MESSAGE_CATALOG,
  SLIDES_PREVIEW_MESSAGES,
  SLIDES_HISTORY_MESSAGES,
  MANUAL_EDITING_MESSAGE_CATALOG,
  EDITING_COMMAND_MESSAGE_CATALOG,
  INSERTION_MESSAGE_CATALOG,
  IMAGE_EDITING_MESSAGE_CATALOG,
  ELEMENT_PROPERTY_MESSAGE_CATALOG,
  DECK_NAVIGATOR_MESSAGE_CATALOG,
  STAGE_ZOOM_MESSAGE_CATALOG,
  DOCUMENT_BUILD_FAILURE_MESSAGES,
  DOCUMENT_RUNTIME_MESSAGES,
  SOURCE_SELECTION_MESSAGES,
  PRESENTATION_EXPORT_MESSAGES,
  ELEMENT_AI_EDIT_MESSAGES,
  SLIDES_BACKEND_FAILURE_MESSAGES,
];
