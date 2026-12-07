<template>
  <div v-if="failure !== null" role="alert">
    <p>{{ workspaceMessage('workspace.projectOverview.page.failed', { reason: failure }) }}</p>
    <BaseButton @click="retry">{{ workspaceMessage('workspace.projectOverview.page.retry') }}</BaseButton>
  </div>
  <component v-else :is="component" :project-id="projectId" :host="host" />
</template>

<script setup lang="ts">
import { defineAsyncComponent, onErrorCaptured, ref, shallowRef } from 'vue';
import { errorToString } from '@linnya/foundation';
import { BaseButton } from '@linnya/renderer-ui';
import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import type { ProjectOverviewPageHost, ProjectOverviewPageContribution } from '@plugin/renderer/pluginContribution';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';

const props = defineProps<{ projectId: string; entry: { pluginId: string; page: ProjectOverviewPageContribution } }>();
const { workspaceMessage } = useWorkspaceLocalization();
const host: ProjectOverviewPageHost = { invoke: (channel, payload) => invokeRendererPluginIpc(props.entry.pluginId, channel, payload) };
const component = shallowRef(defineAsyncComponent(() => props.entry.page.load()));
const failure = ref<string | null>(null);
// 导入和渲染都可能失败；只卸载插件页，让已有导航继续响应。
onErrorCaptured(error => { failure.value = errorToString(error); return false; });
function retry() {
  component.value = defineAsyncComponent(() => props.entry.page.load());
  failure.value = null;
}
</script>
