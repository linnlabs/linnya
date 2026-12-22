export { iconLibraryClient } from './adapters/iconLibraryClient';
export { computeEntityAvatarGeometry, countAvatarGraphemes, type EntityAvatarGeometry } from './functions/entityAvatarGeometry';
export {
  createIconLibraryContentLoader,
  getCachedIconLibraryContent,
  readIconLibraryContent,
  type IconLibraryContentLoader,
  type IconLibraryReadBatchFn,
} from './orchestration/iconLibraryContentCache';
export { loadAgentIconGlyphs, getLoadedAgentIconGlyphs, type AgentIconGlyphMap } from './orchestration/loadAgentIconGlyphs';
export { default as EntityAvatar } from './ui/EntityAvatar.vue';
