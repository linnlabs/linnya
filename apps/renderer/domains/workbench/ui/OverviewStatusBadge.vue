<template>
  <span class="workbench-status" :class="`workbench-status--${health}`" :data-health="health">
    {{ workbenchMessage(`workbench.status.${health}`) }}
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
