import { defineComponent, h, markRaw, type Component } from 'vue';
import { EntityGlyphAvatar } from '@/domains/icon-library';

const glyphAvatarIconCache = new WeakMap<Component, Component>();

/** 菜单里头像统一 20px，与用户 Agent 的头像同一档。 */
const MENU_AVATAR_SIZE = 20;

/**
 * 内置 Agent 只有图标组件、没有图标编号：给它套上与管理页相同的灰底头像，和用户 Agent 排在一起时大小一致。
 * 按图标组件缓存，菜单重算时不重建组件定义。
 */
export function createGlyphAvatarIcon(glyph: Component): Component {
  const cached = glyphAvatarIconCache.get(glyph);
  if (cached) return cached;
  const component = markRaw(defineComponent({
    name: 'BuiltinAgentMenuAvatarIcon',
    setup() {
      return () => h(EntityGlyphAvatar, { glyph, size: MENU_AVATAR_SIZE });
    },
  }));
  glyphAvatarIconCache.set(glyph, component);
  return component;
}
