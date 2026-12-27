<!-- Agent 编辑页右栏：模型、权限、技能、项目与协作开关。 -->
<template>
  <aside class="custom-agent-editor__aside">
    <div class="custom-agent-editor__field">
      <label class="custom-agent-editor__side-label">
        {{ customAgentMessage('customAgents.editor.model') }}
      </label>
      <CustomSelect
        class="custom-agent-editor__select"
        min-width="240px"
        options-align="end"
        option-label-overflow="ellipsis"
        use-portal-to-body
        :model-value="selectedModelValue"
        :options="modelOptions"
        :trigger-aria-label="customAgentMessage('customAgents.editor.model')"
        data-testid="custom-agent-model"
        @update:model-value="updateModel"
      />
    </div>

    <div class="custom-agent-editor__field">
      <label class="custom-agent-editor__side-label">
        {{ customAgentMessage('customAgents.editor.permission') }}
      </label>
      <CustomSelect
        class="custom-agent-editor__select"
        min-width="180px"
        options-align="end"
        use-portal-to-body
        :model-value="draft.permissionCap"
        :options="permissionOptions"
        :trigger-aria-label="customAgentMessage('customAgents.editor.permission')"
        data-testid="custom-agent-permission"
        @update:model-value="updatePermission"
      />
    </div>

    <div class="custom-agent-editor__field">
      <label class="custom-agent-editor__side-label">
        {{ customAgentMessage('customAgents.editor.skills') }}
      </label>
      <CustomAgentSkillsSelect
        :skills="draft.skills"
        @change="skills => emit('patch', { skills })"
      />
    </div>
    <p
      v-if="skillsError"
      class="custom-agent-editor__error"
      role="alert"
      data-testid="custom-agent-skills-error"
    >
      {{ skillsError }}
    </p>

    <div class="custom-agent-editor__field custom-agent-editor__field--stack">
      <label class="custom-agent-editor__side-label is-heading">
        {{ customAgentMessage('customAgents.editor.projects') }}
      </label>
      <div class="custom-agent-editor__chips">
        <TagChip
          v-if="draft.projectIds.length === 0"
          :label="customAgentMessage('customAgents.allProjects')"
          :class-names="neutralChipClassNames"
          data-testid="custom-agent-all-projects-chip"
        />
        <TagChip
          v-for="projectId in draft.projectIds"
          v-else
          :key="projectId"
          :label="resolveProjectName(projectId)"
          closable
          :class-names="neutralChipClassNames"
          @close="removeProject(projectId)"
        />
      </div>
      <CustomSelect
        v-if="projects.length > 0"
        class="custom-agent-editor__add-menu"
        semantic-role="menu"
        variant="minimal"
        min-width="220px"
        hide-arrow
        searchable
        use-portal-to-body
        :bordered="false"
        :model-value="null"
        :options="addableProjectOptions"
        :search-placeholder="customAgentMessage('customAgents.editor.searchProjects')"
        :trigger-aria-label="customAgentMessage('customAgents.editor.addProject')"
        :class-names="{ trigger: 'custom-agent-editor__add-trigger' }"
        data-testid="custom-agent-add-project"
        @update:model-value="addProject"
      >
        <template #selected-value>
          <span class="custom-agent-editor__add-label">
            <AddIcon class="custom-agent-editor__add-icon" />
            <span>{{ customAgentMessage('customAgents.editor.addProject') }}</span>
          </span>
        </template>
      </CustomSelect>
      <p
        v-if="projectsError"
        class="custom-agent-editor__error"
        role="alert"
        data-testid="custom-agent-projects-error"
      >
        {{ projectsError }}
      </p>
    </div>

    <div class="custom-agent-editor__field">
      <label class="custom-agent-editor__side-label">
        {{ customAgentMessage('customAgents.editor.invocable') }}
      </label>
      <Switch
        :model-value="draft.invocable"
        :ariaLabel="customAgentMessage('customAgents.editor.invocable')"
        data-testid="custom-agent-invocable"
        @update:model-value="value => emit('patch', { invocable: value })"
      />
    </div>

    <div class="custom-agent-editor__field">
      <label class="custom-agent-editor__side-label">
        {{ customAgentMessage('customAgents.editor.canDelegate') }}
      </label>
      <Switch
        :model-value="draft.canDelegate"
        :ariaLabel="customAgentMessage('customAgents.editor.canDelegate')"
        data-testid="custom-agent-can-delegate"
        @update:model-value="value => emit('patch', { canDelegate: value })"
      />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CustomAgentPermissionCap } from '@app/schemas/custom-agents';
import {
  CustomSelect,
  Switch,
  TagChip,
  type CustomSelectOption,
  type TagChipClassNames,
} from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import {
  buildConversationModelSelectOptions,
  listConversationModelNames,
  useModelCatalogReadModel,
  useModelPickerReadModel,
} from '@/domains/model-configuration';
import { useSettingsLocalization } from '@/domains/settings/public';
import type { CustomAgentDraft } from '../definitions/customAgentDraft';
import {
  buildAddableProjectOptions,
  buildCustomAgentModelOptions,
  EMPTY_OPTION_VALUE,
  INHERIT_MODEL_VALUE,
} from '../functions/customAgentEditorOptions';
import CustomAgentSkillsSelect from './CustomAgentSkillsSelect.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly draft: CustomAgentDraft;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly skillsError?: string;
  readonly projectsError?: string;
}>();

const emit = defineEmits<{
  patch: [patch: Partial<CustomAgentDraft>];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const modelCatalog = useModelCatalogReadModel();

// ---- 模型选择 ----

const selectedModelValue = computed(() =>
  props.draft.model.kind === 'fixed' ? props.draft.model.modelConfigId : INHERIT_MODEL_VALUE);

const modelOptions = computed<CustomSelectOption<string>[]>(() => {
  const pickerOptions = buildConversationModelSelectOptions({
    snapshot: modelPicker.snapshot.value,
    labels: {
      providerGroup: settingsMessage('settings.modelGroups.provider'),
      customGroup: settingsMessage('settings.modelGroups.custom'),
      unavailable: settingsMessage('settings.modelPicker.runtimeUnavailable'),
    },
  });
  return buildCustomAgentModelOptions({
    currentModel: props.draft.model,
    pickerOptions,
    knownModelIds: listConversationModelNames(modelPicker.snapshot.value),
    catalogModels: modelCatalog.models.value,
    message: customAgentMessage,
  });
});

function updateModel(value: string | null): void {
  if (!value || value === INHERIT_MODEL_VALUE) {
    emit('patch', { model: { kind: 'inherit' } });
    return;
  }
  emit('patch', { model: { kind: 'fixed', modelConfigId: value } });
}

// ---- 权限选择 ----

const permissionOptions = computed<CustomSelectOption<CustomAgentPermissionCap>[]>(() => [
  { value: 'inherit', text: customAgentMessage('customAgents.editor.permissionFollow') },
  { value: 'standard', text: customAgentMessage('customAgents.editor.permissionStandard') },
  { value: 'read_only', text: customAgentMessage('customAgents.editor.permissionReadOnly') },
]);

function updatePermission(value: CustomAgentPermissionCap | null): void {
  if (!value) return;
  emit('patch', { permissionCap: value });
}

const neutralChipClassNames: TagChipClassNames = Object.freeze({
  root: 'custom-agent-chip',
  closeButton: 'custom-agent-chip__close',
});

// ---- 项目标签 ----

const projectNameById = computed(() => new Map(props.projects.map(project => [project.id, project.name] as const)));

function resolveProjectName(projectId: string): string {
  return projectNameById.value.get(projectId) ?? projectId;
}

const addableProjectOptions = computed(() => buildAddableProjectOptions({
  projects: props.projects,
  selectedProjectIds: props.draft.projectIds,
  emptyLabel: customAgentMessage('customAgents.editor.noAddableProjects'),
}));

function addProject(projectId: string | null): void {
  if (!projectId || projectId === EMPTY_OPTION_VALUE) return;
  if (props.draft.projectIds.includes(projectId)) return;
  emit('patch', { projectIds: [...props.draft.projectIds, projectId] });
}

function removeProject(projectId: string): void {
  emit('patch', { projectIds: props.draft.projectIds.filter(id => id !== projectId) });
}
</script>
