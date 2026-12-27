<template>
  <div class="decision-disclosure">
    <button
      type="button"
      class="decision-disclosure__toggle"
      :aria-expanded="expanded"
      :aria-controls="bodyId"
      @click="toggle"
    >
      <span>{{ label }}</span>
      <ChevronIcon class="decision-disclosure__chevron" :class="{ 'is-expanded': expanded }" direction="right" />
    </button>
    <div :id="bodyId" class="decision-disclosure__body" :class="{ 'is-expanded': expanded }" :inert="!expanded">
      <div class="decision-disclosure__clip">
        <!-- 首次展开后才建内容：收起的材料不该先去取图。 -->
        <div v-if="opened" class="decision-disclosure__content"><slot /></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue';
import { ChevronIcon } from '@linnya/renderer-ui/icons';

defineProps<{ label: string }>();
const expanded = ref(false);
const opened = ref(false);
const bodyId = useId();

function toggle(): void {
  opened.value = true;
  expanded.value = !expanded.value;
}
</script>
