export {
  VIEW_TABS_MESSAGES_EN,
  VIEW_TABS_MESSAGES_ZH,
  defaultViewTabsTranslate,
  formatViewTabsMessage,
} from './definitions/viewTabsMessages';
export type { ViewTabsMessageKey } from './definitions/viewTabsMessages';
export type {
  BaseViewTabItem,
  BaseViewTabKind,
  BaseViewTabRenamePayload,
} from './definitions/viewTabsTypes';
export { reorderViewIds, resolveTabDropTarget } from './functions/viewTabReorder';
export type {
  ViewTabDropPlacement,
  ViewTabDropTarget,
  ViewTabGeometryRect,
} from './functions/viewTabReorder';
export { default as BaseViewTabs } from './ui/BaseViewTabs.vue';
