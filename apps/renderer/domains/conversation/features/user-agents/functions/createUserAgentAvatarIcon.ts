import { defineComponent, h, markRaw, type Component } from 'vue';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import { EntityAvatar } from '@/domains/icon-library';

const avatarIconCache = new Map<string, Component>();

function avatarIconKey(icon: CustomAgentIcon): string {
  switch (icon.kind) {
    case 'text': return `text:${icon.text}`;
    case 'builtin': return `builtin:${icon.id}`;
    case 'portrait': return `portrait:${icon.id}:${icon.background ?? 'none'}`;
  }
}

/**
 * 为 CustomSelect 选项生成定尺寸的 EntityAvatar 图标组件，按外观与尺寸缓存避免重复重建组件定义。
 */
export function createUserAgentAvatarIcon(
  icon: CustomAgentIcon,
  color: CustomAgentColor,
  size = 20,
): Component {
  const iconKey = avatarIconKey(icon);
  const cacheKey = `${size}:${color.background}:${color.tone}:${color.glyph ?? 'follow'}:${iconKey}`;
  const cached = avatarIconCache.get(cacheKey);
  if (cached) return cached;

  const component = markRaw(defineComponent({
    name: 'UserAgentMenuAvatarIcon',
    setup() {
      return () => h(EntityAvatar, { icon, color, size });
    },
  }));
  avatarIconCache.set(cacheKey, component);
  return component;
}
