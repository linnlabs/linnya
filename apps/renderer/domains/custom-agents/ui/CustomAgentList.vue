<!-- Agent 列表页：页头、“我的 Agent”（含项目筛选、空态、骨架屏、失败重试）与“内置”组。 -->
<template>
  <div class="custom-agent-list" data-testid="custom-agent-list">
    <PageSectionHeader
      :title="customAgentMessage('customAgents.title')"
      :subtitle="customAgentMessage('customAgents.subtitle')"
    >
      <template #actions>
        <BaseButton
          variant="outline"
          tone="accent"
          size="lg"
          shape="pill"
          block
          data-testid="custom-agent-new"
          @click="emit('create')"
        >
          <template #icon><AddIcon /></template>
          {{ customAgentMessage('customAgents.newAgent') }}
        </BaseButton>
      </template>
    </PageSectionHeader>

    <section class="custom-agent-group" :aria-label="customAgentMessage('customAgents.group.mine')">
      <div class="custom-agent-group__header">
        <h2 class="custom-agent-group__title">{{ customAgentMessage('customAgents.group.mine') }}</h2>
        <CustomSelect
          v-if="showProjectFilter"
          class="custom-agent-group__filter"
          variant="minimal"
          font-size="12px"
          min-width="112px"
          options-align="end"
          use-portal-to-body
          :bordered="false"
          :model-value="projectFilter"
          :options="projectFilterOptions"
          :trigger-aria-label="customAgentMessage('customAgents.filter.ariaLabel')"
          data-testid="custom-agent-project-filter"
          @update:model-value="value => emit('update:projectFilter', value ?? ALL_PROJECTS_FILTER)"
        />
      </div>

      <div v-if="loadState === 'error'" class="custom-agent-state" role="alert">
        <p>{{ customAgentMessage('customAgents.loadFailed') }}</p>
        <BaseButton variant="secondary" size="md" @click="emit('retry')">
          {{ customAgentMessage('customAgents.retry') }}
        </BaseButton>
      </div>

      <SkeletonRows
        v-else-if="loadState !== 'ready'"
        class="custom-agent-skeleton"
        :rows="4"
        size="lg"
        icon
        :label="customAgentMessage('customAgents.group.mine')"
      />

      <div v-else-if="agents.length === 0" class="custom-agent-state" data-testid="custom-agent-empty">
        <p class="custom-agent-state__title">{{ customAgentMessage('customAgents.empty.title') }}</p>
        <BaseButton variant="secondary" size="md" data-testid="custom-agent-empty-new" @click="emit('create')">
          <template #icon><AddIcon /></template>
          {{ customAgentMessage('customAgents.newAgent') }}
        </BaseButton>
      </div>

      <div v-else-if="filteredAgents.length === 0" class="custom-agent-state">
        <p>{{ customAgentMessage('customAgents.empty.filtered') }}</p>
      </div>

      <div v-else class="custom-agent-rows">
        <CustomAgentListRow
          v-for="agent in filteredAgents"
          :key="agent.id"
          :agent="agent"
          :resolve-project-name="resolveProjectName"
          @open="emit('open', agent.id)"
          @duplicate="emit('duplicate', agent)"
          @delete="emit('request-delete', agent)"
        />
      </div>

      <RecentlyDeletedAgentsSection
        v-if="loadState === 'ready'"
        :agents="deletedAgents"
        :expanded="deletedExpanded"
        :restoring-id="restoringDeletedId"
        :now-ms="nowMs"
        @toggle="emit('toggle-deleted')"
        @restore="item => emit('restore-deleted', item)"
      />
    </section>

    <section
      v-if="builtinAgents.length > 0"
      class="custom-agent-group"
      :aria-label="customAgentMessage('customAgents.group.builtin')"
    >
      <div class="custom-agent-group__header">
        <h2 class="custom-agent-group__title">{{ customAgentMessage('customAgents.group.builtin') }}</h2>
      </div>
      <div class="custom-agent-rows">
        <div
          v-for="builtin in builtinAgents"
          :key="builtin.id"
          class="custom-agent-row custom-agent-row--builtin"
          data-testid="custom-agent-builtin-row"
        >
          <span
            class="entity-avatar entity-avatar--gray"
            :style="builtinAvatarStyle"
            aria-hidden="true"
          >
            <component :is="builtin.iconComponent" v-if="builtin.iconComponent" class="entity-avatar__glyph" />
          </span>
          <span class="custom-agent-row__main">
            <span class="custom-agent-row__name">{{ builtin.name }}</span>
            <span class="custom-agent-row__desc">{{ builtin.description }}</span>
          </span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import {
  BaseButton,
  CustomSelect,
  PageSectionHeader,
  SkeletonRows,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { computeEntityAvatarGeometry } from '@/domains/icon-library';
import type { BuiltinAgentSummary } from '../definitions/customAgentDraft';
import { ALL_PROJECTS_FILTER, filterCustomAgentsByProject } from '../functions/customAgentFilters';
import type { CustomAgentDeletedItem } from '../orchestration/useRecentlyDeletedCustomAgents';
import type { CustomAgentsLoadState } from '../store/customAgentsStore';
import CustomAgentListRow from './CustomAgentListRow.vue';
import RecentlyDeletedAgentsSection from './RecentlyDeletedAgentsSection.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly agents: readonly CustomAgentListItem[];
  readonly deletedAgents: readonly CustomAgentDeletedItem[];
  readonly deletedExpanded: boolean;
  readonly restoringDeletedId: string | null;
  readonly nowMs: number;
  readonly loadState: CustomAgentsLoadState;
  readonly builtinAgents: readonly BuiltinAgentSummary[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly projectFilter: string;
}>();

const emit = defineEmits<{
  create: [];
  open: [agentId: string];
  duplicate: [agent: CustomAgentListItem];
  'request-delete': [agent: CustomAgentListItem];
  'toggle-deleted': [];
  'restore-deleted': [item: CustomAgentDeletedItem];
  retry: [];
  'update:projectFilter': [projectId: string];
}>();

const { customAgentMessage } = useCustomAgentLocalization();

const showProjectFilter = computed(() =>
  props.loadState === 'ready' && props.agents.length > 0 && props.projects.length > 1);

const projectFilterOptions = computed<CustomSelectOption<string>[]>(() => [
  { value: ALL_PROJECTS_FILTER, text: customAgentMessage('customAgents.filter.allProjects') },
  ...props.projects.map(project => ({ value: project.id, text: project.name })),
]);

const filteredAgents = computed(() =>
  filterCustomAgentsByProject(props.agents, props.projectFilter));

const projectNameById = computed(() => new Map(props.projects.map(project => [project.id, project.name] as const)));
function resolveProjectName(projectId: string): string | null {
  return projectNameById.value.get(projectId) ?? null;
}

const builtinAvatarGeometry = computeEntityAvatarGeometry(36);
const builtinAvatarStyle: Record<string, string> = {
  '--entity-avatar-size': `${builtinAvatarGeometry.size}px`,
  '--entity-avatar-radius': `${builtinAvatarGeometry.radius}px`,
  '--entity-avatar-glyph-size': `${builtinAvatarGeometry.glyphSize}px`,
};
</script>
