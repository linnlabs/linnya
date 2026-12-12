<template>
  <div class="latex-container">
    <div v-if="source.trim()" class="latex-rendered-content" @click="emit('activate')">
      <KatexRenderer :latex="source" display-mode>
        <template #error>
          <span class="latex-error-message">{{ editorMessage('editor.latexBlock.renderError') }}</span>
        </template>
      </KatexRenderer>
    </div>
    <div v-else class="latex-placeholder" @click="emit('activate')">
      {{ editorMessage('editor.latexBlock.placeholder') }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import KatexRenderer from './KatexRenderer.vue';

defineProps<{ source: string }>();
const emit = defineEmits<{ activate: [] }>();
const { editorMessage } = useEditorLocalization();
</script>
