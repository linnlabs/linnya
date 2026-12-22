<!-- 自定义 Agent 列表行：点整行进入编辑，悬停或聚焦时右侧出现“更多”。 -->
<template>
  <div class="custom-agent-row" data-testid="custom-agent-row">
    <button
      type="button"
      class="custom-agent-row__open"
      @click="emit('open')"
    >
      <EntityAvatar :icon="agent.icon" :color="agent.color" :size="36" />
      <span class="custom-agent-row__main">
        <span class="custom-agent-row__name">{{ agent.name }}</span>
        <span class="custom-agent-row__desc">{{ agent.description }}</span>
      </span>
      <span v-if="projectSummary" class="custom-agent-row__projects" :title="projectSummary">{{ projectSummary }}</span>
    </button>
    <span class="custom-agent-row__actions">
      <CustomAgentMoreMenu :actions="['edit', 'duplicate', 'delete']" @select="handleAction" />
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { EntityAvatar } from '@/domains/icon-library';
import { formatAgentProjectSummary } from '../functions/customAgentFilters';
import CustomAgentMoreMenu, { type CustomAgentMenuAction } from './CustomAgentMoreMenu.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly agent: CustomAgentListItem;
  readonly resolveProjectName: (projectId: string) => string | null;
}>();

const emit = defineEmits<{
  open: [];
  duplicate: [];
  delete: [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();

const projectSummary = computed(() => formatAgentProjectSummary(
  props.agent.project_ids,
  props.resolveProjectName,
  {
    allProjectsLabel: customAgentMessage('customAgents.allProjects'),
    separator: customAgentMessage('customAgents.projectSeparator'),
  },
));

function handleAction(action: CustomAgentMenuAction): void {
  if (action === 'edit') emit('open');
  else if (action === 'duplicate') emit('duplicate');
  else if (action === 'delete') emit('delete');
}
</script>
