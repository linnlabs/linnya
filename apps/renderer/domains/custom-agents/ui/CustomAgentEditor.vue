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
      <button
        ref="avatarButtonRef"
        type="button"
        class="custom-agent-editor__avatar-button"
        :class="{ 'is-open': iconPickerOpen }"
        :aria-label="customAgentMessage('customAgents.editor.changeIcon')"
        :aria-expanded="iconPickerOpen"
        aria-haspopup="dialog"
        data-testid="custom-agent-avatar-button"
        @click="toggleIconPicker"
      >
        <EntityAvatar :icon="previewIcon" :color="draft.color" :size="56" />
      </button>
      <EntityIconPicker
        v-if="iconPickerOpen"
        :open="iconPickerOpen"
        :anchor="avatarButtonRef"
        :icon="previewIcon"
        :color="draft.color"
        @update:icon="handleIconChange"
        @update:color="color => patchDraft({ color })"
        @request-draw="handleRequestDrawIcon"
        @close="iconPickerOpen = false"
      />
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
          :actions="['history', 'duplicate', 'delete']"
          data-testid="custom-agent-editor-more"
          @select="handleMoreAction"
        />
        <BaseButton
          v-if="!isNew"
          variant="secondary"
          size="lg"
          type="button"
          :disabled="saving"
          data-testid="custom-agent-try-chat"
          @click="handleTryChat"
        >
          <template #icon><ChatIcon /></template>
          {{ isDirty ? customAgentMessage('customAgents.editor.saveAndTryChat') : customAgentMessage('customAgents.editor.tryChat') }}
        </BaseButton>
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

      <CustomAgentEditorSidebar
        :draft="draft"
        :projects="projects"
        :skills-error="visibleErrors.skills"
        :projects-error="visibleErrors.projectIds"
        @patch="patchDraft"
        @touch-skills="touchField('skills')"
        @reset-skills-touch="touched.skills = false"
      />
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { CustomAgentIcon } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import {
  BaseButton,
  CustomTextarea,
  CustomTextInput,
  isModalOverlayOpen,
  LinkButton,
} from '@linnya/renderer-ui';
import { ChatIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { EntityAvatar, EntityIconPicker } from '@/domains/icon-library';
import { isMacPlatform } from '@/shared/utils/platform';
import type { CustomAgentDraft, CustomAgentFieldErrors } from '../definitions/customAgentDraft';
import { formatCustomAgentAttribution } from '../functions/customAgentAttribution';
import {
  buildDrawAgentIconPrompt,
  hasCustomAgentFieldErrors,
  resolveDraftPreviewIcon,
  resolveVisibleCustomAgentFieldErrors,
  validateCustomAgentDraft,
} from '../functions/customAgentDraft';
import CustomAgentEditorSidebar from './CustomAgentEditorSidebar.vue';
import CustomAgentMoreMenu, { type CustomAgentMenuAction } from './CustomAgentMoreMenu.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const UNLIMITED_TEXTAREA_HEIGHT = Number.POSITIVE_INFINITY;

const props = defineProps<{
  readonly draft: CustomAgentDraft;
  readonly isNew: boolean;
  readonly isDirty: boolean;
  readonly detail: CustomAgentDetail | null;
  readonly saving: boolean;
  readonly serverErrors: CustomAgentFieldErrors;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}>();

const emit = defineEmits<{
  'update:draft': [next: CustomAgentDraft];
  save: [];
  back: [];
  'open-history': [];
  duplicate: [];
  'request-delete': [];
  'request-draw-icon': [payload: { readonly prompt: string }];
  'request-try-chat': [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { historyTime } = useHistoryTime();

const avatarButtonRef = ref<HTMLButtonElement | null>(null);
const iconPickerOpen = ref(false);
const nameInputRef = ref<InstanceType<typeof CustomTextInput> | null>(null);
const attempted = ref(false);
const touched = reactive({
  name: false,
  description: false,
  systemPrompt: false,
  skills: false,
});

// 切换到另一个 Agent 或新建态时重置字段触碰状态并收起图标浮层。
watch(() => [props.isNew, props.detail?.id] as const, () => {
  iconPickerOpen.value = false;
  attempted.value = false;
  touched.name = false;
  touched.description = false;
  touched.systemPrompt = false;
  touched.skills = false;
});

function toggleIconPicker(): void {
  iconPickerOpen.value = !iconPickerOpen.value;
}

function handleIconChange(nextIcon: CustomAgentIcon | null): void {
  patchDraft({ icon: nextIcon });
}

function handleRequestDrawIcon(): void {
  emit('request-draw-icon', {
    prompt: buildDrawAgentIconPrompt(props.draft.name, customAgentMessage),
  });
}

function touchField(field: keyof typeof touched): void {
  touched[field] = true;
}

function patchDraft(patch: Partial<CustomAgentDraft>): void {
  emit('update:draft', { ...props.draft, ...patch });
}

const previewIcon = computed(() => resolveDraftPreviewIcon(props.draft));

const attributionText = computed(() => {
  if (!props.detail) return '';
  return formatCustomAgentAttribution(props.detail, {
    formatTime: historyTime,
    message: customAgentMessage,
  });
});

const validationErrors = computed(() => validateCustomAgentDraft(props.draft, customAgentMessage));

const visibleErrors = computed<CustomAgentFieldErrors>(() => resolveVisibleCustomAgentFieldErrors({
  draft: props.draft,
  validationErrors: validationErrors.value,
  serverErrors: props.serverErrors,
  touched,
  attempted: attempted.value,
}));

const canSave = computed(() =>
  props.isDirty && !hasCustomAgentFieldErrors(validationErrors.value) && !props.saving);

function handleSave(): void {
  attempted.value = true;
  if (!canSave.value) return;
  emit('save');
}

function handleTryChat(): void {
  if (props.isDirty) {
    attempted.value = true;
    if (!canSave.value) return;
  }
  emit('request-try-chat');
}

function handleMoreAction(action: CustomAgentMenuAction): void {
  if (action === 'history') emit('open-history');
  else if (action === 'duplicate') emit('duplicate');
  else if (action === 'delete') emit('request-delete');
}

// ---- ⌘S / Ctrl+S 保存快捷键 ----

function handleKeydown(event: KeyboardEvent): void {
  if (event.isComposing || isModalOverlayOpen()) return;
  const isMac = isMacPlatform();
  const hasPrimary = isMac ? (event.metaKey && !event.ctrlKey) : (event.ctrlKey && !event.metaKey);
  if (!hasPrimary || event.shiftKey || event.altKey) return;
  if (event.key.toLowerCase() !== 's') return;
  // 拦截并阻断冒泡，避免传到 window 上的应用全局文档保存快捷键。
  event.preventDefault();
  event.stopPropagation();
  handleSave();
}

onMounted(() => {
  if (props.isNew) {
    nameInputRef.value?.focus();
  }
  document.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown);
});
</script>
