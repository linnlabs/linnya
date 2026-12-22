<!--
  Agent 新建与编辑页（同一个组件）。
  顶部返回“Agent”，头部含 56px 头像、22px 标题位名称输入、创建/修改记录、“更多”和“保存”；
  主体左宽右窄（280px），窗口窄到放不下两栏时右栏移到左栏下面。
-->
<template>
  <form
    class="custom-agent-editor"
    novalidate
    data-testid="custom-agent-editor"
    @submit.prevent="handleSave"
  >
    <LinkButton
      class="custom-agent-editor__back"
      tone="muted"
      data-testid="custom-agent-back"
      @click="emit('back')"
    >
      <template #icon><ChevronIcon direction="left" class="custom-agent-editor__back-icon" /></template>
      {{ customAgentMessage('customAgents.editor.back') }}
    </LinkButton>

    <header class="custom-agent-editor__header">
      <EntityAvatar :icon="previewIcon" :color="draft.color" :size="56" />
      <div class="custom-agent-editor__identity">
        <CustomTextInput
          ref="nameInputRef"
          :model-value="draft.name"
          class="custom-agent-editor__name-field"
          control-class="custom-agent-editor__name-input"
          :bordered="false"
          :placeholder="customAgentMessage('customAgents.editor.namePlaceholder')"
          :aria-label="customAgentMessage('customAgents.editor.name')"
          :aria-invalid="Boolean(visibleErrors.name)"
          data-testid="custom-agent-name"
          @update:model-value="value => patchDraft({ name: value })"
          @blur="touchField('name')"
        />
        <p v-if="attributionText" class="custom-agent-editor__attribution" data-testid="custom-agent-attribution">
          {{ attributionText }}
        </p>
        <p
          v-if="visibleErrors.name"
          class="custom-agent-editor__error"
          role="alert"
          data-testid="custom-agent-name-error"
        >
          {{ visibleErrors.name }}
        </p>
      </div>
      <div class="custom-agent-editor__header-actions">
        <CustomAgentMoreMenu
          v-if="!isNew"
          :actions="['delete']"
          data-testid="custom-agent-editor-more"
          @select="handleMoreAction"
        />
        <BaseButton
          variant="primary"
          size="lg"
          type="submit"
          :disabled="!canSave"
          data-testid="custom-agent-save"
        >
          {{ saving ? customAgentMessage('customAgents.editor.saving') : customAgentMessage('customAgents.editor.save') }}
        </BaseButton>
      </div>
    </header>

    <div class="custom-agent-editor__columns">
      <section class="custom-agent-editor__main">
        <div class="custom-agent-editor__text-group">
          <label class="custom-agent-editor__label" for="custom-agent-description">
            {{ customAgentMessage('customAgents.editor.description') }}
          </label>
          <CustomTextarea
            id="custom-agent-description"
            :model-value="draft.description"
            class="custom-agent-editor__desc-field"
            control-class="custom-agent-editor__desc-input"
            :rows="2"
            :auto-grow="true"
            :auto-grow-max-height="UNLIMITED_TEXTAREA_HEIGHT"
            :placeholder="customAgentMessage('customAgents.editor.descriptionPlaceholder')"
            :aria-invalid="Boolean(visibleErrors.description)"
            data-testid="custom-agent-description"
            @update:model-value="value => patchDraft({ description: value })"
            @blur="touchField('description')"
          />
          <p
            v-if="visibleErrors.description"
            class="custom-agent-editor__error"
            role="alert"
            data-testid="custom-agent-description-error"
          >
            {{ visibleErrors.description }}
          </p>
        </div>

        <div class="custom-agent-editor__text-group custom-agent-editor__text-group--grow">
          <label class="custom-agent-editor__label" for="custom-agent-system-prompt">
            {{ customAgentMessage('customAgents.editor.systemPrompt') }}
          </label>
          <CustomTextarea
            id="custom-agent-system-prompt"
            :model-value="draft.systemPrompt"
            class="custom-agent-editor__prompt-field"
            control-class="custom-agent-editor__prompt-input"
            :rows="18"
            :auto-grow="true"
            :auto-grow-max-height="UNLIMITED_TEXTAREA_HEIGHT"
            :placeholder="customAgentMessage('customAgents.editor.systemPromptPlaceholder')"
            :aria-invalid="Boolean(visibleErrors.systemPrompt)"
            data-testid="custom-agent-system-prompt"
            @update:model-value="value => patchDraft({ systemPrompt: value })"
            @blur="touchField('systemPrompt')"
          />
          <p
            v-if="visibleErrors.systemPrompt"
            class="custom-agent-editor__error"
            role="alert"
            data-testid="custom-agent-system-prompt-error"
          >
            {{ visibleErrors.systemPrompt }}
          </p>
        </div>
      </section>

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
            v-if="visibleErrors.skills"
            class="custom-agent-editor__error"
            role="alert"
            data-testid="custom-agent-skills-error"
          >
            {{ visibleErrors.skills }}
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
            v-if="visibleErrors.projectIds"
            class="custom-agent-editor__error"
            role="alert"
            data-testid="custom-agent-projects-error"
          >
            {{ visibleErrors.projectIds }}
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
            @update:model-value="value => patchDraft({ invocable: value })"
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
            @update:model-value="value => patchDraft({ canDelegate: value })"
          />
        </div>
      </aside>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { ManagedSkill } from '@app/schemas';
import type { CustomAgentPermissionCap, CustomAgentSkills } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import {
  BaseButton,
  CustomSelect,
  CustomTextarea,
  CustomTextInput,
  isModalOverlayOpen,
  LinkButton,
  SegmentedTabs,
  Switch,
  TagChip,
  type CustomSelectOption,
  type SegmentedTabItem,
  type TagChipClassNames,
} from '@linnya/renderer-ui';
import { AddIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { EntityAvatar } from '@/domains/icon-library';
import {
  buildConversationModelSelectOptions,
  listConversationModelNames,
  useModelCatalogReadModel,
  useModelPickerReadModel,
} from '@/domains/model-configuration';
import { useSettingsLocalization } from '@/domains/settings/public';
import { listAvailableSkills } from '@/domains/skills';
import { isMacPlatform } from '@/shared/utils/platform';
import type { CustomAgentDraft, CustomAgentFieldErrors } from '../definitions/customAgentDraft';
import { formatCustomAgentAttribution } from '../functions/customAgentAttribution';
import {
  hasCustomAgentFieldErrors,
  resolveDraftPreviewIcon,
  validateCustomAgentDraft,
} from '../functions/customAgentDraft';
import CustomAgentMoreMenu, { type CustomAgentMenuAction } from './CustomAgentMoreMenu.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const INHERIT_MODEL_VALUE = '__inherit__';
const EMPTY_OPTION_VALUE = '__empty__';
const UNLIMITED_TEXTAREA_HEIGHT = Number.POSITIVE_INFINITY;

const props = defineProps<{
  readonly draft: CustomAgentDraft;
  readonly isNew: boolean;
  readonly isDirty: boolean;
  readonly detail: CustomAgentDetail | null;
  readonly saving: boolean;
  readonly serverErrors: CustomAgentFieldErrors;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly resolveAgentName: (agentId: string) => string | null;
}>();

const emit = defineEmits<{
  'update:draft': [next: CustomAgentDraft];
  save: [];
  back: [];
  'request-delete': [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { settingsMessage } = useSettingsLocalization();
const { historyTime } = useHistoryTime();
const modelPicker = useModelPickerReadModel();
const modelCatalog = useModelCatalogReadModel();

const nameInputRef = ref<InstanceType<typeof CustomTextInput> | null>(null);
const attempted = ref(false);
const touched = reactive({
  name: false,
  description: false,
  systemPrompt: false,
  skills: false,
});

// 切换到另一个 Agent 或新建态时重置字段触碰状态。
watch(() => [props.isNew, props.detail?.id] as const, () => {
  attempted.value = false;
  touched.name = false;
  touched.description = false;
  touched.systemPrompt = false;
  touched.skills = false;
});

function touchField(field: keyof typeof touched): void {
  touched[field] = true;
}

function patchDraft(patch: Partial<CustomAgentDraft>): void {
  emit('update:draft', { ...props.draft, ...patch });
}

const previewIcon = computed(() => resolveDraftPreviewIcon(props.draft, props.isNew));

const attributionText = computed(() => {
  if (!props.detail) return '';
  return formatCustomAgentAttribution(props.detail, {
    formatTime: historyTime,
    message: customAgentMessage,
    resolveAgentName: props.resolveAgentName,
  });
});

// ---- 校验与保存状态 ----

const validationErrors = computed(() => validateCustomAgentDraft(props.draft, customAgentMessage));

const visibleErrors = computed<CustomAgentFieldErrors>(() => {
  const showName = Boolean(props.serverErrors.name)
    || attempted.value
    || touched.name
    || (props.draft.name.trim().length > 0 && Boolean(validationErrors.value.name));
  const showDescription = attempted.value
    || touched.description
    || (props.draft.description.trim().length > 0 && Boolean(validationErrors.value.description));
  const showSystemPrompt = attempted.value
    || touched.systemPrompt
    || (props.draft.systemPrompt.trim().length > 0 && Boolean(validationErrors.value.systemPrompt));
  const showSkills = attempted.value
    || touched.skills
    || props.draft.skillsMode === 'selected' && props.draft.selectedSkills.length > 0 && Boolean(validationErrors.value.skills);
  const showProjects = Boolean(props.serverErrors.projectIds) || Boolean(validationErrors.value.projectIds);

  return {
    ...(showName ? { name: props.serverErrors.name ?? validationErrors.value.name } : {}),
    ...(showDescription ? { description: validationErrors.value.description } : {}),
    ...(showSystemPrompt ? { systemPrompt: validationErrors.value.systemPrompt } : {}),
    ...(showSkills ? { skills: validationErrors.value.skills } : {}),
    ...(showProjects ? { projectIds: props.serverErrors.projectIds ?? validationErrors.value.projectIds } : {}),
  };
});

const canSave = computed(() =>
  props.isDirty && !hasCustomAgentFieldErrors(validationErrors.value) && !props.saving);

function handleSave(): void {
  attempted.value = true;
  if (!canSave.value) return;
  emit('save');
}

function handleMoreAction(action: CustomAgentMenuAction): void {
  if (action === 'delete') emit('request-delete');
}

// ---- 模型选择 ----

const selectedModelValue = computed(() =>
  props.draft.model.kind === 'fixed' ? props.draft.model.modelConfigId : INHERIT_MODEL_VALUE);

function catalogModelName(modelConfigId: string): string | null {
  return modelCatalog.models.value.find(model => model.id === modelConfigId)?.display_name ?? null;
}

const modelOptions = computed<CustomSelectOption<string>[]>(() => {
  const pickerOptions = buildConversationModelSelectOptions({
    snapshot: modelPicker.snapshot.value,
    labels: {
      providerGroup: settingsMessage('settings.modelGroups.provider'),
      customGroup: settingsMessage('settings.modelGroups.custom'),
      unavailable: settingsMessage('settings.modelPicker.runtimeUnavailable'),
    },
  });
  const knownNames = listConversationModelNames(modelPicker.snapshot.value);
  const fixedId = props.draft.model.kind === 'fixed' ? props.draft.model.modelConfigId : null;
  const unavailableOption: CustomSelectOption<string>[] = [];
  if (fixedId && !knownNames.has(fixedId)) {
    const knownCatalogName = catalogModelName(fixedId);
    unavailableOption.push({
      value: fixedId,
      text: knownCatalogName
        ? customAgentMessage('customAgents.editor.modelUnavailable', { name: knownCatalogName })
        : customAgentMessage('customAgents.editor.modelUnknownUnavailable'),
      disabled: true,
    });
  }
  return [
    { value: INHERIT_MODEL_VALUE, text: customAgentMessage('customAgents.editor.modelFollow') },
    ...unavailableOption,
    ...pickerOptions,
  ];
});

function updateModel(value: string | null): void {
  if (!value || value === INHERIT_MODEL_VALUE) {
    patchDraft({ model: { kind: 'inherit' } });
    return;
  }
  patchDraft({ model: { kind: 'fixed', modelConfigId: value } });
}

// ---- 权限选择 ----

const permissionOptions = computed<CustomSelectOption<CustomAgentPermissionCap>[]>(() => [
  { value: 'inherit', text: customAgentMessage('customAgents.editor.permissionFollow') },
  { value: 'standard', text: customAgentMessage('customAgents.editor.permissionStandard') },
  { value: 'read_only', text: customAgentMessage('customAgents.editor.permissionReadOnly') },
]);

function updatePermission(value: CustomAgentPermissionCap | null): void {
  if (!value) return;
  patchDraft({ permissionCap: value });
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
  if (mode !== 'selected') touched.skills = false;
  patchDraft({ skillsMode: mode as CustomAgentSkills['mode'] });
}

const addableSkillOptions = computed<CustomSelectOption<string>[]>(() => {
  const selected = new Set(props.draft.selectedSkills);
  const candidates = availableSkills.value
    .filter(skill => !selected.has(skill.name))
    .map<CustomSelectOption<string>>(skill => ({
      value: skill.name,
      text: skill.name,
    }));
  if (candidates.length === 0) {
    return [{ value: EMPTY_OPTION_VALUE, text: customAgentMessage('customAgents.editor.noAddableSkills'), disabled: true }];
  }
  return candidates;
});

function addSkill(name: string | null): void {
  if (!name || name === EMPTY_OPTION_VALUE) return;
  if (props.draft.selectedSkills.includes(name)) return;
  touched.skills = true;
  patchDraft({ selectedSkills: [...props.draft.selectedSkills, name] });
}

function removeSkill(name: string): void {
  touched.skills = true;
  patchDraft({ selectedSkills: props.draft.selectedSkills.filter(item => item !== name) });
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

const addableProjectOptions = computed<CustomSelectOption<string>[]>(() => {
  const selected = new Set(props.draft.projectIds);
  const candidates = props.projects
    .filter(project => !selected.has(project.id))
    .map<CustomSelectOption<string>>(project => ({
      value: project.id,
      text: project.name,
    }));
  if (candidates.length === 0) {
    return [{ value: EMPTY_OPTION_VALUE, text: customAgentMessage('customAgents.editor.noAddableProjects'), disabled: true }];
  }
  return candidates;
});

function addProject(projectId: string | null): void {
  if (!projectId || projectId === EMPTY_OPTION_VALUE) return;
  if (props.draft.projectIds.includes(projectId)) return;
  patchDraft({ projectIds: [...props.draft.projectIds, projectId] });
}

function removeProject(projectId: string): void {
  patchDraft({ projectIds: props.draft.projectIds.filter(id => id !== projectId) });
}

// ---- ⌘S / Ctrl+S 保存快捷键 ----

function handleKeydown(event: KeyboardEvent): void {
  if (event.isComposing || isModalOverlayOpen()) return;
  const isMac = isMacPlatform();
  const hasPrimary = isMac ? (event.metaKey && !event.ctrlKey) : (event.ctrlKey && !event.metaKey);
  if (!hasPrimary || event.shiftKey || event.altKey) return;
  if (event.key.toLowerCase() !== 's') return;
  // 拦截并阻断冒泡，避免触发应用全局文档保存快捷键弹出“无打开的文件”提示。
  event.preventDefault();
  event.stopPropagation();
  handleSave();
}

let mounted = true;
onMounted(() => {
  if (props.isNew) {
    nameInputRef.value?.focus();
  }
  document.addEventListener('keydown', handleKeydown);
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
  document.removeEventListener('keydown', handleKeydown);
});
</script>
