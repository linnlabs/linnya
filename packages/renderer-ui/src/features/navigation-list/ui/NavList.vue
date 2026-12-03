<template>
  <div class="linnya-ui-nav-list">
    <slot />
  </div>
</template>

<script setup lang="ts">
import type { NavListSlots } from '../definitions/navList';

/** 竖排条目的容器，只负责条目之间的间距；role（group、listbox、tablist 等）由调用方给。 */
defineSlots<NavListSlots>();
</script>
