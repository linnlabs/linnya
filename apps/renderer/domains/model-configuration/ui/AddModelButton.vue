<template>
  <BaseButton
    variant="outline"
    tone="accent"
    size="sm"
  >
    <template #icon>
      <AddIcon />
    </template>
    {{ label }}
  </BaseButton>
</template>

<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';

defineProps<{ readonly label: string }>();
</script>
