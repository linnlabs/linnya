import type { MessageCatalogContribution } from '@app/localization';
import { DECK_NAVIGATOR_MESSAGE_CATALOG } from '../features/deckNavigator/definitions/deckNavigatorMessageCatalog';
import { EDITING_COMMAND_MESSAGE_CATALOG } from '../features/editingCommands';
import { INSERTION_MESSAGE_CATALOG } from '../features/elementInsertion';
import { ELEMENT_PROPERTY_MESSAGE_CATALOG } from '../features/elementProperties';
import { IMAGE_EDITING_MESSAGE_CATALOG } from '../features/imageEditing';
import { MANUAL_EDITING_MESSAGE_CATALOG } from '../features/manualEditing/ui';
import { SLIDES_HISTORY_MESSAGES } from '../features/presentationHistory/definitions/historyMessages';
import { SLIDES_PREVIEW_MESSAGES } from '../features/presentationPreview/definitions/previewMessages';
import { SLIDES_PREVIEW_MESSAGE_CATALOG } from '../features/previewRenderState/definitions/slidesPreviewMessageCatalog';
import { STAGE_ZOOM_MESSAGE_CATALOG } from '../features/stageZoom/definitions/stageZoomMessageCatalog';
import { SLIDES_TOOL_CARD_MESSAGE_CATALOG } from '../tool-cards/definitions/slidesToolCardMessageCatalog';

/** 插件激活时注册的全部文案表；新增一张表必须加到这里，并使用全局唯一的 owner。 */
export const SLIDES_MESSAGE_CATALOGS: readonly MessageCatalogContribution[] = [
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
];
