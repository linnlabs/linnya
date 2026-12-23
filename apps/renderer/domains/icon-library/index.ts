import { defineAsyncComponent } from 'vue';

export { default as EntityAvatar } from './ui/EntityAvatar.vue';
export { default as EntityGlyphAvatar } from './ui/EntityGlyphAvatar.vue';
/** 选图标浮层按需异步加载，不进入应用首屏 bundle。 */
export const EntityIconPicker = defineAsyncComponent(() => import('./ui/EntityIconPicker.vue'));
