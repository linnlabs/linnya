<!--
  外观由图标组件提供的实体（内置 Agent、插件登记的 Agent）用的头像：固定灰色浅底，几何规则与 EntityAvatar 相同。
  这些实体没有图标编号，也不能改颜色，所以不走 EntityAvatar 的图标读取。
-->
<template>
  <span class="entity-avatar" :style="rootStyle" aria-hidden="true">
    <component :is="glyph" v-if="glyph" class="entity-avatar__glyph" />
  </span>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import { computeEntityAvatarGeometry } from '../functions/entityAvatarGeometry';
import { resolveEntityAvatarColors } from '../functions/entityAvatarColors';
import '../styles/entityAvatar.css';

const props = defineProps<{
  /** 插件登记时可以不给图标，此时只画灰底。 */
  readonly glyph?: Component;
  readonly size: number;
}>();

const rootStyle = computed<Record<string, string>>(() => {
  const geometry = computeEntityAvatarGeometry(props.size);
  return {
    '--entity-avatar-size': `${geometry.size}px`,
    '--entity-avatar-radius': `${geometry.radius}px`,
    '--entity-avatar-glyph-size': `${geometry.glyphSize}px`,
    ...resolveEntityAvatarColors({ background: 'gray', tone: 'soft', glyph: null }),
  };
});
</script>
