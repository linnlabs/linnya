<!--
  apps/renderer/app/pages/PluginStorePage/PluginStorePage.vue

  插件页面：装配 plugin-store domain 的整页视图，停用任务插件前的影响从总览取数。
-->
<template>
  <div class="main-flow">
    <div class="page-main-content">
      <PluginStoreView :read-task-impact="readTaskImpact" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { readTaskImpact } from '@/domains/workbench';
import PluginStoreView from '@/domains/plugin-store/ui/PluginStoreView.vue';
</script>
