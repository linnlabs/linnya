<!--
  Agent 历史版本只读查看页：与编辑页同页切换，不弹窗、不另开页面。
  顶部“‹ 返回编辑”与编辑页的“‹ Agent”在同一位置；头部显示所选版本头像、名称、“{谁} {时间} 保存”与“恢复这一版”；
  左栏只读展示说明和系统提示词，右栏 240px 放版本列表（最新在上）和只读设置行。
-->
<template>
  <div class="custom-agent-history" data-testid="custom-agent-history">
    <SkeletonRows
      v-if="listLoading && versions.length === 0"
      class="custom-agent-skeleton"
      :rows="6"
      :label="customAgentMessage('customAgents.history.versionsHeading')"
    />

    <div v-else-if="loadError" class="custom-agent-state" role="alert">
      <p>{{ loadError }}</p>
      <div class="custom-agent-state__actions">
        <BaseButton variant="secondary" size="md" @click="emit('retry')">
          {{ customAgentMessage('customAgents.retry') }}
        </BaseButton>
        <BaseButton variant="ghost" size="md" @click="emit('back-to-edit')">
          {{ customAgentMessage('customAgents.history.backToEdit') }}
        </BaseButton>
      </div>
    </div>

    <template v-else-if="selectedVersion">
      <LinkButton
        class="custom-agent-editor__back"
        tone="muted"
        :disabled="restoring"
        data-testid="custom-agent-history-back"
        @click="emit('back-to-edit')"
      >
        <template #icon><ChevronIcon direction="left" class="custom-agent-editor__back-icon" /></template>
        {{ customAgentMessage('customAgents.history.backToEdit') }}
      </LinkButton>

      <header class="custom-agent-editor__header">
        <EntityAvatar
          :icon="selectedVersion.definition.icon"
          :color="selectedVersion.definition.color"
          :size="56"
        />
        <div class="custom-agent-editor__identity">
          <h1 class="custom-agent-history__name" data-testid="custom-agent-history-name">
            {{ selectedVersion.definition.name }}
          </h1>
          <p class="custom-agent-editor__attribution" data-testid="custom-agent-history-subtitle">
            {{ savedSubtitle }}
          </p>
        </div>
        <div class="custom-agent-editor__header-actions">
          <BaseButton
            v-if="canRestoreSelected"
            variant="primary"
            size="lg"
            :disabled="restoring || detailLoading"
            data-testid="custom-agent-history-restore"
            @click="emit('restore')"
          >
            {{ restoring
              ? customAgentMessage('customAgents.history.restoring')
              : customAgentMessage('customAgents.history.restore') }}
          </BaseButton>
        </div>
      </header>

      <div class="custom-agent-editor__columns">
        <section class="custom-agent-editor__main">
          <div class="custom-agent-editor__text-group">
            <h2 class="custom-agent-editor__label">
              {{ customAgentMessage('customAgents.editor.description') }}
            </h2>
            <div
              class="custom-agent-history__readonly-box custom-agent-history__readonly-box--desc"
              data-testid="custom-agent-history-description"
            >
              {{ selectedVersion.definition.description }}
            </div>
          </div>

          <div class="custom-agent-editor__text-group custom-agent-editor__text-group--grow">
            <h2 class="custom-agent-editor__label">
              {{ customAgentMessage('customAgents.editor.systemPrompt') }}
            </h2>
            <div
              class="custom-agent-history__readonly-box custom-agent-history__readonly-box--prompt"
              data-linnya-scrollbar="large"
              data-testid="custom-agent-history-prompt"
            >
              {{ selectedVersion.definition.systemPrompt }}
            </div>
          </div>
        </section>

        <aside class="custom-agent-editor__aside custom-agent-history__aside">
          <div
            class="custom-agent-history__list"
            role="listbox"
            :aria-label="customAgentMessage('customAgents.history.versionsHeading')"
            data-linnya-scrollbar="small"
            data-testid="custom-agent-history-list"
          >
            <button
              v-for="item in versions"
              :key="item.version"
              type="button"
              role="option"
              class="custom-agent-history__item"
              :class="{ 'is-selected': item.version === selectedVersionNumber }"
              :aria-selected="item.version === selectedVersionNumber"
              :data-version="item.version"
              data-testid="custom-agent-history-item"
              @click="emit('select-version', item.version)"
            >
              <span class="custom-agent-history__item-main">
                <span class="custom-agent-history__item-time">{{ historyTime(item.created_at) }}</span>
                <span class="custom-agent-history__item-actor">
                  {{ formatVersionRowActor({ changedBy: item.changed_by, restored: item.restored }, customAgentMessage) }}
                </span>
              </span>
              <span
                v-if="item.version === currentVersion"
                class="custom-agent-history__current-badge"
              >
                {{ customAgentMessage('customAgents.history.currentBadge') }}
              </span>
            </button>
          </div>

          <dl class="custom-agent-history__settings" data-testid="custom-agent-history-settings">
            <div v-for="row in settingsRows" :key="row.key" class="custom-agent-history__setting-row">
              <dt class="custom-agent-history__setting-label">{{ row.label }}</dt>
              <dd class="custom-agent-history__setting-value">{{ row.value }}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { ManagedSkill } from '@app/schemas';
import type { CustomAgentVersion } from '@app/schemas/custom-agents';
import { BaseButton, LinkButton, SkeletonRows } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { EntityAvatar } from '@/domains/icon-library';
import {
  listConversationModelNames,
  useModelCatalogReadModel,
  useModelPickerReadModel,
} from '@/domains/model-configuration';
import { listAvailableSkills } from '@/domains/skills';
import {
  buildVersionSettingsRows,
  formatVersionRowActor,
  formatVersionSavedSubtitle,
} from '../functions/customAgentHistory';
import type { CustomAgentVersionSummaryItem } from '../orchestration/useCustomAgentVersionHistory';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

const props = defineProps<{
  readonly versions: readonly CustomAgentVersionSummaryItem[];
  readonly currentVersion: number | null;
  readonly selectedVersionNumber: number | null;
  readonly selectedVersion: CustomAgentVersion | null;
  readonly listLoading: boolean;
  readonly detailLoading: boolean;
  readonly loadError: string;
  readonly restoring: boolean;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}>();

const emit = defineEmits<{
  'select-version': [version: number];
  restore: [];
  'back-to-edit': [];
  retry: [];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { historyTime } = useHistoryTime();
const modelPicker = useModelPickerReadModel();
const modelCatalog = useModelCatalogReadModel();

const availableSkills = shallowRef<readonly ManagedSkill[] | null>(null);

const canRestoreSelected = computed(() =>
  props.selectedVersion !== null
  && props.currentVersion !== null
  && props.selectedVersion.version !== props.currentVersion);

const savedSubtitle = computed(() => {
  if (!props.selectedVersion) return '';
  return formatVersionSavedSubtitle(
    {
      changedBy: props.selectedVersion.changedBy,
      createdAt: props.selectedVersion.createdAt,
    },
    { formatTime: historyTime, message: customAgentMessage },
  );
});

const projectNamesById = computed(() => new Map(
  props.projects.map(project => [project.id, project.name] as const),
));

const availableSkillNames = computed(() =>
  availableSkills.value ? new Set(availableSkills.value.map(skill => skill.name)) : null);

const settingsRows = computed(() => {
  if (!props.selectedVersion) return [];
  return buildVersionSettingsRows(props.selectedVersion.definition, {
    knownModelNames: listConversationModelNames(modelPicker.snapshot.value),
    catalogModels: modelCatalog.models.value,
    availableSkillNames: availableSkillNames.value,
    projectNamesById: projectNamesById.value,
    message: customAgentMessage,
  });
});

let mounted = true;
onMounted(() => {
  void listAvailableSkills()
    .then((skills) => {
      if (mounted) availableSkills.value = skills;
    })
    .catch((error: unknown) => {
      console.warn('[custom-agents] 读取技能列表失败', error);
    });
});

onBeforeUnmount(() => {
  mounted = false;
});
</script>
