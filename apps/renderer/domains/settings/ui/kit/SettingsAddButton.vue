<!--
  apps/renderer/domains/settings/ui/kit/SettingsAddButton.vue

  设置页里新增一项的入口，放在 SettingsPage 或 SettingsSection 的 actions 插槽。
  所有设置页共用同一种大小和颜色，用户换一页也认得出“在这里添加”。
-->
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
