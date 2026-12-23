<!--
  实体通用头像（Agent、项目等共用）。
  不感知具体业务实体，只按内置图标或文字与颜色绘制：
  - builtin：按需加载内置路径图形；
  - text：1–2 个用户可见字。
  加载完成前只显示底色，不闪问号，不把 SVG 源码插进页面。
-->
<template>
  <span
    class="entity-avatar"
    :class="[`entity-avatar--${color}`]"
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
  </span>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { isAgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import { computeEntityAvatarGeometry } from '../functions/entityAvatarGeometry';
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

watch(
  () => (props.icon.kind === 'builtin' ? props.icon.id : null),
  (id) => {
    if (id === null || glyphs.value) return;
    void loadAgentIconGlyphs().then((loaded) => {
      glyphs.value = loaded;
    });
  },
  { immediate: true },
);

const builtinPath = computed<string | null>(() => {
  if (props.icon.kind !== 'builtin' || !glyphs.value) return null;
  return isAgentIconId(props.icon.id) ? glyphs.value[props.icon.id] : null;
});

const rootStyle = computed<Record<string, string>>(() => {
  const geometry = computeEntityAvatarGeometry(
    props.size,
    props.icon.kind === 'text' ? props.icon.text : '',
  );
  return {
    '--entity-avatar-size': `${geometry.size}px`,
    '--entity-avatar-radius': `${geometry.radius}px`,
    '--entity-avatar-glyph-size': `${geometry.glyphSize}px`,
    '--entity-avatar-font-size': `${geometry.textFontSize}px`,
  };
});
</script>
