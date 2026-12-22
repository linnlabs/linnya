<!--
  实体通用头像（Agent、项目等共用）。
  不感知具体业务实体，只按 icon 来源与颜色绘制：
  - builtin：按需加载内置路径图形；
  - custom：经 icon-library:read 合并缓存读取，tintable 用 CSS mask 上色，其余用 <img> 铺满且不加底色；
  - text：1–2 个用户可见字。
  加载完成前只显示底色，不闪问号，不把 SVG 源码插进页面。
-->
<template>
  <span
    class="entity-avatar"
    :class="[`entity-avatar--${color}`, { 'is-full-bleed': isFullBleed }]"
    :style="rootStyle"
    aria-hidden="true"
  >
    <span v-if="icon.kind === 'text'" class="entity-avatar__text">{{ icon.text }}</span>
    <svg
      v-else-if="icon.kind === 'builtin' && builtinPath"
      class="entity-avatar__glyph"
      viewBox="0 0 20 20"
      fill="currentColor"
    >
      <path :d="builtinPath" />
    </svg>
    <span
      v-else-if="icon.kind === 'custom' && customItem?.tintable"
      class="entity-avatar__mask"
    />
    <img
      v-else-if="icon.kind === 'custom' && customItem && !customItem.tintable"
      class="entity-avatar__image"
      :src="customItem.data_url"
      alt=""
      draggable="false"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { isAgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import type { IconLibraryReadItem } from '@app/schemas/icon-library-requests';
import { computeEntityAvatarGeometry } from '../functions/entityAvatarGeometry';
import {
  getCachedIconLibraryContent,
  iconLibraryContentRevision,
  readIconLibraryContent,
} from '../orchestration/iconLibraryContentCache';
import {
  getLoadedAgentIconGlyphs,
  loadAgentIconGlyphs,
  type AgentIconGlyphMap,
} from '../orchestration/loadAgentIconGlyphs';
import '../styles/entityAvatar.css';

const props = withDefaults(defineProps<{
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly size?: number;
}>(), {
  size: 32,
});

const glyphs = shallowRef<AgentIconGlyphMap | null>(getLoadedAgentIconGlyphs());
const customItem = shallowRef<IconLibraryReadItem | null>(null);
let customReadSeq = 0;

watch(
  () => [props.icon, iconLibraryContentRevision.value] as const,
  ([icon], previous) => {
    customReadSeq += 1;
    const seq = customReadSeq;
    const prevIcon = previous?.[0];
    const isSameCustomIcon = icon.kind === 'custom'
      && prevIcon?.kind === 'custom'
      && prevIcon.iconId === icon.iconId;

    if (icon.kind === 'builtin') {
      customItem.value = null;
      if (!glyphs.value) {
        void loadAgentIconGlyphs().then((loaded) => {
          glyphs.value = loaded;
        });
      }
      return;
    }
    if (icon.kind === 'custom') {
      const cached = getCachedIconLibraryContent(icon.iconId);
      if (cached !== undefined) {
        customItem.value = cached;
        return;
      }
      // 同一图标因推送失效重读时保留旧图直到新图返回，避免闪烁。
      if (!isSameCustomIcon) {
        customItem.value = null;
      }
      void readIconLibraryContent(icon.iconId).then((loaded) => {
        if (seq === customReadSeq) customItem.value = loaded;
      });
      return;
    }
    customItem.value = null;
  },
  { immediate: true },
);

const builtinPath = computed<string | null>(() => {
  if (props.icon.kind !== 'builtin' || !glyphs.value) return null;
  return isAgentIconId(props.icon.id) ? glyphs.value[props.icon.id] : null;
});

const isFullBleed = computed(() =>
  props.icon.kind === 'custom' && customItem.value !== null && !customItem.value.tintable);

const rootStyle = computed<Record<string, string>>(() => {
  const geometry = computeEntityAvatarGeometry(
    props.size,
    props.icon.kind === 'text' ? props.icon.text : '',
  );
  const style: Record<string, string> = {
    '--entity-avatar-size': `${geometry.size}px`,
    '--entity-avatar-radius': `${geometry.radius}px`,
    '--entity-avatar-glyph-size': `${geometry.glyphSize}px`,
    '--entity-avatar-font-size': `${geometry.textFontSize}px`,
  };
  if (props.icon.kind === 'custom' && customItem.value?.tintable) {
    style['--entity-avatar-mask-image'] = `url("${customItem.value.data_url}")`;
  }
  return style;
});
</script>
