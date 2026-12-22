import { defineAsyncComponent } from 'vue';

export { iconLibraryClient } from './adapters/iconLibraryClient';
export { computeEntityAvatarGeometry, countAvatarGraphemes, type EntityAvatarGeometry } from './functions/entityAvatarGeometry';
export {
  formatIconImportFailureSummary,
  resolveIconLibraryFailureMessage,
  type IconImportFileFailure,
  type IconLibraryFailure,
} from './functions/iconImportErrors';
export {
  ENTITY_AVATAR_COLOR_ORDER,
  filterBuiltinIcons,
  ORDERED_BUILTIN_ICONS,
  type BuiltinIconEntry,
} from './functions/iconSearch';
export { normalizeIconImportName, truncateEntityIconText } from './functions/iconTextGraphemes';
export {
  createIconLibraryContentLoader,
  getCachedIconLibraryContent,
  iconLibraryContentRevision,
  invalidateIconLibraryContentCache,
  readIconLibraryContent,
  type IconLibraryContentLoader,
  type IconLibraryReadBatchFn,
} from './orchestration/iconLibraryContentCache';
export { loadAgentIconGlyphs, getLoadedAgentIconGlyphs, type AgentIconGlyphMap } from './orchestration/loadAgentIconGlyphs';
export {
  useIconLibraryCollection,
  type IconImportBatchOutcome,
  type IconImportFileSource,
  type IconLibraryCollectionClientPort,
  type IconLibraryCollectionDeps,
} from './orchestration/useIconLibraryCollection';
export { default as EntityAvatar } from './ui/EntityAvatar.vue';
/** 选图标浮层按需异步加载，不进入应用首屏 bundle。 */
export const EntityIconPicker = defineAsyncComponent(() => import('./ui/EntityIconPicker.vue'));
