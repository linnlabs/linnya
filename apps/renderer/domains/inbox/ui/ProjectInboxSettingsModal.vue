<!-- 项目来件设置弹窗：复用 ProjectInboxSettingsBar，支持指定项目或跨项目选择要配置的项目。 -->
<template>
  <Modal
    :is-visible="isVisible"
    :title="inboxMessage('inbox.settings.title')"
    width="560px"
    min-height="auto"
    @close="emit('close')"
  >
    <template v-if="selectedProjectName" #title-extra>
      <span class="project-inbox-scope" data-testid="inbox-settings-project-name">{{ selectedProjectName }}</span>
    </template>

    <div class="project-inbox-settings-modal" data-testid="inbox-settings-modal">
      <div v-if="projects.length === 0" class="project-inbox-settings-modal__state" role="status">
        {{ inboxMessage('inbox.settings.noProjects') }}
      </div>

      <template v-else>
        <div v-if="allowProjectSwitch" class="project-inbox-settings-modal__project">
          <span class="project-inbox-settings__label">{{ inboxMessage('inbox.settings.selectProject') }}</span>
          <CustomSelect
            :model-value="activeProjectId"
            :options="projectOptions"
            :placeholder="inboxMessage('inbox.settings.selectProjectPlaceholder')"
            :trigger-aria-label="inboxMessage('inbox.settings.selectProject')"
            :search-placeholder="inboxMessage('inbox.settings.selectProject')"
            searchable
            show-selected-checkmark
            use-portal-to-body
            option-label-overflow="ellipsis"
            data-testid="inbox-settings-project-select"
            @update:model-value="selectProject"
          />
        </div>

        <SkeletonRows
          v-if="controller.loadState.value === 'loading'"
          :rows="2"
          :label="inboxMessage('inbox.settings.loading')"
        />

        <div
          v-else-if="controller.loadState.value === 'error'"
          class="project-inbox-settings-modal__state"
          role="alert"
          data-testid="inbox-settings-load-error"
        >
          <span>{{ controller.loadError.value || inboxMessage('inbox.settings.loadFailed') }}</span>
          <BaseButton variant="secondary" size="sm" @click="controller.reload()">
            {{ inboxMessage('inbox.list.retry') }}
          </BaseButton>
        </div>

        <ProjectInboxSettingsBar
          v-else-if="activeProjectId"
          :settings="controller.settings.value"
          :conversations="conversations"
          :conversations-loading="conversationsLoading"
          :disabled="controller.saving.value"
          :error="controller.saveError.value"
          @update-muted="controller.setMuted"
          @update-conversation="controller.setDeliveryConversation"
        />
      </template>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue';
import { BaseButton, CustomSelect, Modal, SkeletonRows, type CustomSelectOption } from '@linnya/renderer-ui';
import type { InboxConversationOption, InboxOverviewProject } from '../definitions/inbox';
import { useProjectInboxSettings } from '../orchestration/useProjectInboxSettings';
import ProjectInboxSettingsBar from './ProjectInboxSettingsBar.vue';
import { useInboxLocalization } from './useInboxLocalization';
import '../styles/index.css';

const props = withDefaults(defineProps<{
  readonly isVisible: boolean;
  readonly projectId: string | null;
  readonly projects: readonly InboxOverviewProject[];
  readonly conversations: readonly InboxConversationOption[];
  readonly conversationsLoading?: boolean;
}>(), {
  conversationsLoading: false,
});

const emit = defineEmits<{
  close: [];
  'select-project': [projectId: string];
}>();

const { inboxMessage } = useInboxLocalization();

const activeProjectId = computed<string | null>(() => {
  if (props.projectId && props.projects.some(item => item.project_id === props.projectId)) {
    return props.projectId;
  }
  return props.projects[0]?.project_id ?? null;
});

const allowProjectSwitch = computed(() => props.projects.length > 1);

const duplicateNames = computed(() => {
  const counts = new Map<string, number>();
  for (const project of props.projects) {
    counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
  }
  return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name));
});

const projectOptions = computed<readonly CustomSelectOption<string>[]>(() => (
  props.projects.map(project => ({
    value: project.project_id,
    text: project.name,
    ...(duplicateNames.value.has(project.name) ? { description: project.project_id } : {}),
  }))
));

const selectedProjectName = computed(() => {
  if (!activeProjectId.value) return null;
  return props.projects.find(item => item.project_id === activeProjectId.value)?.name ?? null;
});

const controller = useProjectInboxSettings({
  visible: toRef(props, 'isVisible'),
  projectId: activeProjectId,
  message: inboxMessage,
});

function selectProject(nextProjectId: string | null): void {
  if (!nextProjectId || nextProjectId === activeProjectId.value) return;
  emit('select-project', nextProjectId);
}
</script>
