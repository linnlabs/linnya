<!-- packages/renderer-ui/src/features/feedback/ui/PageSectionHeader.vue -->
<template>
  <header
    class="page-section-header"
    :class="{
      'linnya-ui-is-title-compact': titleSize === 'compact',
      'linnya-ui-has-tabs': hasTabsSlot,
      'page-section-header--compact': size === 'compact',
    }"
  >
    <div class="page-section-header__main">
      <div class="page-section-header__left">
        <div class="page-section-header__title-block">
          <div class="page-section-header__title-row">
            <span v-if="hasIconSlot" class="page-section-header__icon">
              <slot name="icon" />
            </span>
            <component :is="headingTag" class="page-section-header__title">
              {{ title }}
            </component>
            <slot name="title-after" />
          </div>
          <p v-if="subtitle" class="page-section-header__subtitle">
            {{ subtitle }}
          </p>
        </div>

        <p v-if="meta" class="page-section-header__meta">
          {{ meta }}
        </p>
      </div>

      <div v-if="hasActionsSlot" class="page-section-header__actions">
        <slot name="actions" />
      </div>
    </div>

    <div v-if="hasTabsSlot" class="page-section-header__tabs">
      <slot name="tabs" />
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue';

const props = withDefaults(defineProps<{
  title: string;
  subtitle?: string;
  meta?: string;
  headingLevel?: 1 | 2;
  /**
   * 整个页头的大小。`compact` 用于内容密集、经常打开的整页：标题与工具同一行，页签紧跟在下面。
   */
  size?: 'default' | 'compact';
  /** 只改标题字号，留白不变，用于面板分区。整页的小号页头用 `size`。 */
  titleSize?: 'default' | 'compact';
}>(), {
  subtitle: undefined,
  meta: undefined,
  headingLevel: 1,
  size: 'default',
  titleSize: 'default',
});

const slots = useSlots();

const hasIconSlot = computed(() => Boolean(slots.icon));
const hasActionsSlot = computed(() => Boolean(slots.actions));
const hasTabsSlot = computed(() => Boolean(slots.tabs));
const headingTag = computed(() => `h${props.headingLevel}`);
</script>
