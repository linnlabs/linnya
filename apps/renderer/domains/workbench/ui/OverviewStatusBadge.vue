<template>
  <span class="workbench-status" :class="`workbench-status--${health}`" :data-health="health">
    <span class="workbench-status__dot" aria-hidden="true" />
    <span>{{ workbenchMessage(`workbench.status.${health}`) }}</span>
  </span>
</template>

<script setup lang="ts">
import type { WorkbenchProjectHealth } from '@app/schemas/workbench';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{
  readonly health: WorkbenchProjectHealth;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
</script>
