<template>
  <button
    type="button"
    class="document-history-version"
    :class="{ 'is-selected': selected }"
    :disabled="disabled"
    @click="emit('select')"
  >
    <span class="document-history-version-title">{{ description.title }}</span>
    <span v-if="description.detail || currentLabel" class="document-history-version-detail">
      {{ [currentLabel, description.detail].filter(Boolean).join(' · ') }}
    </span>
    <span v-if="description.conversation" class="document-history-version-detail">
      {{ description.conversation }}
    </span>
  </button>
</template>

<script setup lang="ts">
import type { DocumentVersionDescription } from '../functions/describeDocumentVersion';

defineProps<{
  description: DocumentVersionDescription;
  /** “当前版本”；不是当前版本时为 null。 */
  currentLabel: string | null;
  selected: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{ select: [] }>();
</script>
