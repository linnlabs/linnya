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

    <div class="custom-agent-editor__field custom-agent-editor__field--stack">
      <label class="custom-agent-editor__side-label is-heading">
        {{ customAgentMessage('customAgents.editor.skills') }}
      </label>
      <SegmentedTabs
        :model-value="draft.skillsMode"
        :tabs="skillTabs"
        :aria-label="customAgentMessage('customAgents.editor.skills')"
        data-testid="custom-agent-skills-mode"
        @update:model-value="updateSkillsMode"
      />
      <template v-if="draft.skillsMode === 'selected'">
        <div v-if="draft.selectedSkills.length > 0" class="custom-agent-editor__chips">
          <TagChip
            v-for="skillName in draft.selectedSkills"
            :key="skillName"
            :label="formatSkillChipLabel(skillName)"
            closable
            :class-names="skillChipClassNames(skillName)"
            @close="removeSkill(skillName)"
          />
        </div>
        <CustomSelect
          class="custom-agent-editor__add-menu"
          semantic-role="menu"
          variant="minimal"
          min-width="240px"
          hide-arrow
          searchable
          use-portal-to-body
          :bordered="false"
          :model-value="null"
          :options="addableSkillOptions"
          :search-placeholder="customAgentMessage('customAgents.editor.searchSkills')"
          :trigger-aria-label="customAgentMessage('customAgents.editor.addSkill')"
          :class-names="{ trigger: 'custom-agent-editor__add-trigger' }"
          data-testid="custom-agent-add-skill"
          @update:model-value="addSkill"
        >
          <template #selected-value>
            <span class="custom-agent-editor__add-label">
              <AddIcon class="custom-agent-editor__add-icon" />
              <span>{{ customAgentMessage('customAgents.editor.addSkill') }}</span>
            </span>
          </template>
        </CustomSelect>
      </template>
      <p
        v-if="skillsError"
        class="custom-agent-editor__error"
        role="alert"
        data-testid="custom-agent-skills-error"
      >
        {{ skillsError }}
      </p>
    </div>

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
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import type { ManagedSkill } from '@app/schemas';
import type { CustomAgentPermissionCap } from '@app/schemas/custom-agents';
import {
  CustomSelect,
  SegmentedTabs,
  Switch,
  TagChip,
  type CustomSelectOption,
  type SegmentedTabItem,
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
import { listAvailableSkills } from '@/domains/skills';
import type { CustomAgentDraft } from '../definitions/customAgentDraft';
import {
  buildAddableProjectOptions,
  buildAddableSkillOptions,
  buildCustomAgentModelOptions,
  EMPTY_OPTION_VALUE,
  INHERIT_MODEL_VALUE,
} from '../functions/customAgentEditorOptions';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly draft: CustomAgentDraft;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly skillsError?: string;
  readonly projectsError?: string;
}>();

const emit = defineEmits<{
  patch: [patch: Partial<CustomAgentDraft>];
  'touch-skills': [];
  'reset-skills-touch': [];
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

// ---- 技能选择 ----

const availableSkills = shallowRef<readonly ManagedSkill[]>([]);
const skillsLoaded = ref(false);

const availableSkillNames = computed(() => new Set(availableSkills.value.map(skill => skill.name)));

const skillTabs = computed<readonly SegmentedTabItem[]>(() => [
  { id: 'all', label: customAgentMessage('customAgents.editor.skillsAll') },
  { id: 'selected', label: customAgentMessage('customAgents.editor.skillsSelected') },
  { id: 'none', label: customAgentMessage('customAgents.editor.skillsNone') },
]);

function updateSkillsMode(mode: string): void {
  if (mode !== 'all' && mode !== 'selected' && mode !== 'none') return;
  if (mode !== 'selected') emit('reset-skills-touch');
  emit('patch', { skillsMode: mode });
}

const addableSkillOptions = computed(() => buildAddableSkillOptions({
  availableSkills: availableSkills.value,
  selectedSkills: props.draft.selectedSkills,
  emptyLabel: customAgentMessage('customAgents.editor.noAddableSkills'),
}));

function addSkill(name: string | null): void {
  if (!name || name === EMPTY_OPTION_VALUE) return;
  if (props.draft.selectedSkills.includes(name)) return;
  emit('touch-skills');
  emit('patch', { selectedSkills: [...props.draft.selectedSkills, name] });
}

function removeSkill(name: string): void {
  emit('touch-skills');
  emit('patch', { selectedSkills: props.draft.selectedSkills.filter(item => item !== name) });
}

function isSkillUninstalled(name: string): boolean {
  return skillsLoaded.value && !availableSkillNames.value.has(name);
}

function formatSkillChipLabel(name: string): string {
  return isSkillUninstalled(name)
    ? customAgentMessage('customAgents.editor.skillUninstalled', { name })
    : name;
}

const neutralChipClassNames: TagChipClassNames = Object.freeze({
  root: 'custom-agent-chip',
  closeButton: 'custom-agent-chip__close',
});

const missingChipClassNames: TagChipClassNames = Object.freeze({
  root: 'custom-agent-chip is-missing',
  closeButton: 'custom-agent-chip__close',
});

function skillChipClassNames(name: string): TagChipClassNames {
  return isSkillUninstalled(name) ? missingChipClassNames : neutralChipClassNames;
}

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

let mounted = true;
onMounted(() => {
  void listAvailableSkills()
    .then((skills) => {
      if (!mounted) return;
      availableSkills.value = skills;
      skillsLoaded.value = true;
    })
    .catch((error: unknown) => {
      console.warn('[custom-agents] 读取技能列表失败', error);
    });
});

onBeforeUnmount(() => {
  mounted = false;
});
</script>
