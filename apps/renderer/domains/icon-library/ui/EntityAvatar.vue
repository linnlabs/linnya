<!--
  实体通用头像（Agent、项目等共用）。
  不感知具体业务实体，只按内置图标或文字与配色绘制：
  - builtin：按需加载内置图形；
  - portrait：手绘人物图片，铺满整个头像；有背景时才按圆角裁切，无背景时露出完整轮廓；
  - text：1–2 个用户可见字。
  加载完成前只显示底色，不闪问号，不把 SVG 源码插进页面。
-->
<template>
  <span
    class="entity-avatar"
    :class="{ 'is-clipped': icon.kind === 'portrait' && icon.background !== null }"
    :style="rootStyle"
    aria-hidden="true"
  >
    <span v-if="icon.kind === 'text'" class="entity-avatar__text">{{ icon.text }}</span>
    <AgentIconGlyphShape
      v-else-if="icon.kind === 'builtin' && builtinGlyph"
      class="entity-avatar__glyph"
      :glyph="builtinGlyph"
    />
    <img
      v-else-if="portraitImage"
      class="entity-avatar__portrait"
      :src="portraitImage"
      alt=""
      draggable="false"
    >
  </span>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { isAgentIconId, isAgentPortraitId } from '@app/schemas/agent-icons';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import type { AgentIconGlyph } from '../definitions/agentIconGlyphs';
import { AGENT_PORTRAIT_IMAGES } from '../definitions/agentPortraitImages';
import { computeEntityAvatarGeometry } from '../functions/entityAvatarGeometry';
import { resolveEntityAvatarColors, resolvePortraitBackground } from '../functions/entityAvatarColors';
import {
  getLoadedAgentIconGlyphs,
  loadAgentIconGlyphs,
  type AgentIconGlyphMap,
} from '../orchestration/loadAgentIconGlyphs';
import AgentIconGlyphShape from './AgentIconGlyphShape.vue';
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

const builtinGlyph = computed<AgentIconGlyph | null>(() => {
  if (props.icon.kind !== 'builtin' || !glyphs.value) return null;
  return isAgentIconId(props.icon.id) ? glyphs.value[props.icon.id] : null;
});

const portraitImage = computed<string | null>(() => {
  if (props.icon.kind !== 'portrait') return null;
  return isAgentPortraitId(props.icon.id) ? AGENT_PORTRAIT_IMAGES[props.icon.id] : null;
});

const rootStyle = computed<Record<string, string>>(() => {
  const geometry = computeEntityAvatarGeometry(
    props.size,
    props.icon.kind === 'text' ? props.icon.text : '',
  );
  const colors = props.icon.kind === 'portrait'
    ? { backgroundColor: resolvePortraitBackground(props.icon.background) }
    : resolveEntityAvatarColors(props.color);
  return {
    '--entity-avatar-size': `${geometry.size}px`,
    '--entity-avatar-radius': `${geometry.radius}px`,
    '--entity-avatar-glyph-size': `${geometry.glyphSize}px`,
    '--entity-avatar-font-size': `${geometry.textFontSize}px`,
    ...colors,
  };
});
</script>
