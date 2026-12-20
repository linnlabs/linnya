<!-- packages/renderer-ui/src/features/feedback/ui/PageSectionHeader.vue -->
<template>
  <header
    class="page-section-header"
    :class="{
      'linnya-ui-is-title-compact': titleSize === 'compact',
      'linnya-ui-has-tabs': hasTabsSlot,
      'page-section-header--tabs-only': tabsOnly,
    }"
  >
    <template v-if="tabsOnly">
      <component :is="headingTag" class="page-section-header__accessible-title">{{ title }}</component>
      <slot name="tabs" />
      <slot name="actions" />
    </template>
    <template v-else>
      <div class="page-section-header__main">
        <div class="page-section-header__left">
          <div class="page-section-header__title-block">
            <div class="page-section-header__title-row">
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
    </template>
  </header>
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue';

const props = withDefaults(defineProps<{
  title: string;
  subtitle?: string;
  meta?: string;
  headingLevel?: 1 | 2;
  /** 页签作为可见标题时仍保留可被读屏定位的标题。 */
  tabsOnly?: boolean;
  titleSize?: 'default' | 'compact';
}>(), {
  subtitle: undefined,
  meta: undefined,
  headingLevel: 1,
  titleSize: 'default',
});

const slots = useSlots();

const hasActionsSlot = computed(() => Boolean(slots.actions));
const hasTabsSlot = computed(() => Boolean(slots.tabs));
const headingTag = computed(() => `h${props.headingLevel}`);
</script>
