<!-- Agent 列表：设置页页头（项目筛选与新建）、我的 Agent（空态、骨架屏、失败重试、最近删除）与“内置”组。 -->
<template>
  <SettingsPage :title="customAgentMessage('customAgents.title')" data-testid="custom-agent-list">
    <template #actions>
      <div class="custom-agent-list__actions">
        <CustomSelect
          v-if="showProjectFilter"
          class="custom-agent-list__filter"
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
        <BaseButton
          variant="outline"
          tone="accent"
          size="lg"
          shape="pill"
          data-testid="custom-agent-new"
          @click="emit('create')"
        >
          <template #icon><AddIcon /></template>
          {{ customAgentMessage('customAgents.newAgent') }}
        </BaseButton>
      </div>
    </template>

    <section class="custom-agent-group custom-agent-group--mine" :aria-label="customAgentMessage('customAgents.title')">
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
        :label="customAgentMessage('customAgents.title')"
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
        <!-- 从对话里打开时会先筛到当前项目，空列表容易让人以为自己的 Agent 不见了，给一步看到全部的出口。 -->
        <BaseButton variant="secondary" size="md" @click="emit('update:projectFilter', ALL_PROJECTS_FILTER)">
          {{ customAgentMessage('customAgents.empty.showAllProjects') }}
        </BaseButton>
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
      <h3 class="custom-agent-group__title">{{ customAgentMessage('customAgents.group.builtin') }}</h3>
      <div class="custom-agent-rows">
        <div
          v-for="builtin in builtinAgents"
          :key="builtin.id"
          class="custom-agent-row custom-agent-row--builtin"
          data-testid="custom-agent-builtin-row"
        >
          <EntityGlyphAvatar :glyph="builtin.iconComponent" :size="36" />
          <span class="custom-agent-row__main">
            <span class="custom-agent-row__name">{{ builtin.name }}</span>
            <span class="custom-agent-row__desc">{{ builtin.description }}</span>
          </span>
        </div>
      </div>
    </section>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import {
  BaseButton,
  CustomSelect,
  SkeletonRows,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { EntityGlyphAvatar } from '@/domains/icon-library';
import { SettingsPage } from '@/domains/settings/public';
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
</script>
