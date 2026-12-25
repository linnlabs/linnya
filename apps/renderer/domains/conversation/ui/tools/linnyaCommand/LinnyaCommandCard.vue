<template>
  <div class="linnya-command-card">
    <div v-if="commandLine" class="linnya-command-card__command-line">
      <span class="linnya-command-card__prompt" aria-hidden="true">$</span>
      <code class="linnya-command-card__command">{{ commandLine }}</code>
    </div>
    <pre v-if="output" class="linnya-command-card__output" data-linnya-scrollbar="small">{{ output }}</pre>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ToolCardPresentation } from '../types';
import type { LinnyaCommandPresentationData } from './definitions/linnyaCommandPresentation';
import './LinnyaCommandCard.css';

const props = defineProps<{
  presentation: ToolCardPresentation<LinnyaCommandPresentationData>;
}>();

const commandLine = computed(() => props.presentation.data.commandLine ?? '');
const output = computed(() => (props.presentation.data.kind === 'completed' ? props.presentation.data.output : ''));
</script>
