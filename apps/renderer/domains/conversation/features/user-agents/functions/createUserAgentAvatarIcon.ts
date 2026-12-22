import { defineComponent, h, markRaw, type Component } from 'vue';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import { EntityAvatar } from '@/domains/icon-library';

const avatarIconCache = new Map<string, Component>();

/**
 * 为 CustomSelect 选项生成定尺寸的 EntityAvatar 图标组件，按外观与尺寸缓存避免重复重建组件定义。
 */
export function createUserAgentAvatarIcon(
  icon: CustomAgentIcon,
  color: CustomAgentColor,
  size = 20,
): Component {
  const iconKey = icon.kind === 'text'
    ? `text:${icon.text}`
    : icon.kind === 'builtin'
      ? `builtin:${icon.id}`
      : `custom:${icon.iconId}`;
  const cacheKey = `${size}:${color}:${iconKey}`;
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
