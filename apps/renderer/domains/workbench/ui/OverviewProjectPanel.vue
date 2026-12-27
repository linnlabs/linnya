<!--
  原地展开的项目面板：标题行、项目状态（查看与就地修改）、进展文档、正在进行、异常、任务与最近产出。
  空的区块整段省略。
-->
<template>
  <section
    class="workbench-panel workbench-project-panel"
    data-testid="workbench-project-panel"
    :data-project-id="project.project_id"
  >
    <header class="workbench-panel__header">
      <h2 class="workbench-project-panel__title" :data-linnya-tooltip="project.name" data-linnya-tooltip-truncated-only>
        <MiddleTruncateText :text="project.name" />
      </h2>
      <div class="workbench-panel__header-actions">
        <BaseButton
          variant="plain"
          size="sm"
          data-testid="workbench-project-panel-open"
          @click="emit('open', { kind: 'project', projectId: project.project_id })"
        >
          {{ workbenchMessage('workbench.project.open') }}
        </BaseButton>
        <IconButton
          size="sm"
          :label="workbenchMessage('workbench.project.newConversation')"
          data-testid="workbench-project-new-conversation"
          @click="emit('open', { kind: 'new-conversation', projectId: project.project_id })"
        >
          <CommentAddIcon />
        </IconButton>
        <IconButton
          size="sm"
          variant="ghost"
          :label="workbenchMessage('workbench.close')"
          data-testid="workbench-panel-close"
          @click="emit('close')"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </header>

    <div class="workbench-project-panel__body">
      <!-- 状态 -->
      <section class="workbench-project-panel__section" data-testid="workbench-project-status-section">
        <form
          v-if="editingStatus"
          class="workbench-status-editor"
          data-testid="workbench-status-editor"
          @submit.prevent="handleSaveStatus"
        >
          <fieldset class="workbench-status-editor__radios" :disabled="savingStatus">
            <legend class="workbench-status-editor__label">{{ workbenchMessage('workbench.status.healthLabel') }}</legend>
            <div class="workbench-status-editor__radio-row">
              <CustomRadio
                v-for="option in HEALTH_OPTIONS"
                :key="option"
                v-model="draftHealth"
                :value="option"
                :name="`project-health-${project.project_id}`"
                :disabled="savingStatus"
              >
                <span class="workbench-status-option" :class="`workbench-status-option--${option}`">
                  {{ workbenchMessage(`workbench.status.${option}`) }}
                </span>
              </CustomRadio>
            </div>
          </fieldset>

          <div class="workbench-status-editor__field">
            <div class="workbench-status-editor__field-head">
              <label :for="headlineInputId" class="workbench-status-editor__label">
                {{ workbenchMessage('workbench.status.headlineLabel') }}
              </label>
              <span class="workbench-status-editor__counter">
                {{ trimmedHeadlineLength }} / {{ WORKBENCH_HEADLINE_MAX_LENGTH }}
              </span>
            </div>
            <CustomTextInput
              :id="headlineInputId"
              ref="headlineInput"
              size="compact"
              :model-value="draftHeadline"
              :disabled="savingStatus"
              :maxlength="WORKBENCH_HEADLINE_MAX_LENGTH"
              :placeholder="workbenchMessage('workbench.status.headlinePlaceholder')"
              data-testid="workbench-status-headline-input"
              @update:model-value="handleHeadlineInput"
            />
          </div>

          <p v-if="statusError" class="workbench-panel__error" role="alert" data-testid="workbench-status-error">
            {{ statusError }}
          </p>

          <div class="workbench-status-editor__actions">
            <BaseButton
              v-if="project.status"
              variant="plain"
              size="sm"
              :disabled="savingStatus"
              class="workbench-status-editor__clear"
              data-testid="workbench-status-clear"
              @click="handleClearStatus"
            >
              {{ workbenchMessage('workbench.clear') }}
            </BaseButton>
            <div class="workbench-status-editor__actions-right">
              <BaseButton
                variant="plain"
                size="sm"
                :disabled="savingStatus"
                data-testid="workbench-status-cancel"
                @click="cancelEditStatus"
              >
                {{ workbenchMessage('workbench.cancel') }}
              </BaseButton>
              <BaseButton
                type="submit"
                variant="primary"
                size="sm"
                :disabled="!canSubmitStatus"
                data-testid="workbench-status-save"
              >
                {{ workbenchMessage('workbench.save') }}
              </BaseButton>
            </div>
          </div>
        </form>

        <div v-else-if="project.status" class="workbench-project-panel__status-view">
          <div class="workbench-project-panel__status-head">
            <OverviewStatusBadge :health="project.status.health" />
            <span class="workbench-project-panel__status-by">
              {{ statusAttribution }}
            </span>
            <BaseButton
              variant="plain"
              size="sm"
              class="workbench-project-panel__status-edit"
              data-testid="workbench-status-edit"
              @click="startEditStatus"
            >
              {{ workbenchMessage('workbench.status.edit') }}
            </BaseButton>
          </div>
          <p class="workbench-project-panel__headline">{{ project.status.headline }}</p>
        </div>

        <!-- 状态和进展文档共用同一来源标记，未读取的状态不能当作尚未填写。 -->
        <p v-else-if="progressUnavailable" class="workbench-panel__muted">{{ workbenchMessage('workbench.project.statusUnread') }}</p>
        <div v-else class="workbench-project-panel__status-empty">
          <BaseButton
            variant="plain"
            size="sm"
            class="workbench-project-panel__inline-action"
            data-testid="workbench-status-write"
            @click="startEditStatus"
          >
            {{ workbenchMessage('workbench.status.writePrompt') }}
          </BaseButton>
        </div>
      </section>

      <!-- 进展文档 -->
      <section class="workbench-project-panel__section" data-testid="workbench-project-progress-section">
        <template v-if="project.progress">
          <div class="workbench-project-panel__section-head">
            <h3 class="workbench-project-panel__section-title">
              {{ workbenchMessage('workbench.progress.title') }}
            </h3>
            <div class="workbench-project-panel__section-actions">
              <BaseButton
                variant="plain"
                size="sm"
                data-testid="workbench-progress-open"
                @click="openDocument(project.progress.document_node_id, project.progress.title)"
              >
                {{ workbenchMessage('workbench.progress.openDocument') }}
              </BaseButton>
              <BaseButton
                variant="plain"
                size="sm"
                data-testid="workbench-progress-change"
                @click="emit('choose-progress', project)"
              >
                {{ workbenchMessage('workbench.progress.change') }}
              </BaseButton>
              <BaseButton
                variant="plain"
                size="sm"
                data-testid="workbench-progress-clear"
                @click="emit('clear-progress', project)"
              >
                {{ workbenchMessage('workbench.progress.clear') }}
              </BaseButton>
            </div>
          </div>

          <p class="workbench-project-panel__progress-meta">
            <span class="workbench-project-panel__progress-name">
              {{ stripDocumentExtension(project.progress.title) }}
            </span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ workbenchMessage('workbench.progress.updated', { time: historyTime(project.progress.updated_at) }) }}</span>
            <template v-if="project.progress.pending_revision_count === null">
              <span class="workbench-sep" aria-hidden="true">·</span>
              <span>{{ workbenchMessage('workbench.progress.pendingUnread') }}</span>
            </template>
            <template v-else-if="project.progress.pending_revision_count > 0">
              <span class="workbench-sep" aria-hidden="true">·</span>
              <span class="workbench-project-panel__pending">
                {{ workbenchMessage('workbench.progress.pending', { count: project.progress.pending_revision_count }) }}
              </span>
            </template>
          </p>

          <div class="workbench-project-panel__excerpt">
            <p v-if="project.progress.excerpt_markdown === null" class="workbench-panel__muted">
              {{ workbenchMessage('workbench.progress.unread') }}
            </p>
            <slot
              v-else-if="project.progress.excerpt_markdown.trim()"
              name="excerpt"
              :markdown="project.progress.excerpt_markdown"
            />
            <p v-else class="workbench-panel__muted">
              {{ workbenchMessage('workbench.progress.empty') }}
            </p>
          </div>
        </template>

        <template v-else-if="progressUnavailable">
          <h3 class="workbench-project-panel__section-title">
            {{ workbenchMessage('workbench.progress.title') }}
          </h3>
          <p class="workbench-panel__muted">{{ workbenchMessage('workbench.progress.sourceUnread') }}</p>
        </template>

        <div v-else class="workbench-project-panel__progress-empty">
          <BaseButton
            variant="plain"
            size="sm"
            class="workbench-project-panel__inline-action"
            data-testid="workbench-progress-choose"
            @click="emit('choose-progress', project)"
          >
            {{ workbenchMessage('workbench.progress.choose') }}
          </BaseButton>
        </div>
      </section>

      <!-- 正在进行 -->
      <section
        v-if="project.running.length > 0 || runsUncertain"
        class="workbench-project-panel__section"
        data-testid="workbench-project-running-section"
      >
        <h3 class="workbench-project-panel__section-title">
          {{ workbenchMessage('workbench.running.title') }}
        </h3>
        <ul v-if="runGroups.length > 0" class="workbench-list">
          <template v-for="group in runGroups" :key="group.run.run_id">
            <li>
              <WorkbenchRunRow
                :run="group.run"
                @open="openConversation(group.run.conversation_id)"
              />
            </li>
            <li v-for="child in group.children" :key="child.run_id">
              <WorkbenchRunRow
                :run="child"
                child
                :parent-agent-name="agentName(group.run.agent_id)"
                @open="openConversation(child.conversation_id)"
              />
            </li>
          </template>
        </ul>
        <p v-else class="workbench-panel__muted" data-testid="workbench-runs-unread">
          {{ workbenchMessage('workbench.running.unread') }}
        </p>
      </section>

      <!-- 异常 -->
      <section
        v-if="project.notices.length > 0"
        class="workbench-project-panel__section"
        data-testid="workbench-project-notices-section"
      >
        <h3 class="workbench-project-panel__section-title">
          {{ workbenchMessage('workbench.notices.title') }}
        </h3>
        <WorkbenchNoticeList :notices="project.notices" @open="openNotice" />
      </section>

      <!-- 任务与最近产出 -->
      <section
        v-if="project.tasks.state !== 'no_table' || project.outputs.length > 0"
        class="workbench-project-panel__section"
        data-testid="workbench-project-tasks-section"
      >
        <template v-if="project.tasks.state !== 'no_table'">
          <h3 class="workbench-project-panel__section-title">
            {{ workbenchMessage('workbench.tasks.title') }}
          </h3>
          <WorkbenchTaskCounts :tasks="project.tasks" />
        </template>

        <div v-if="project.outputs.length > 0" class="workbench-project-panel__outputs">
          <h3 class="workbench-project-panel__section-title">
            {{ workbenchMessage('workbench.outputs.title') }}
          </h3>
          <ul class="workbench-project-panel__output-list">
            <li v-for="output in project.outputs" :key="output.document_node_id">
              <button
                type="button"
                class="workbench-project-panel__output-row"
                data-testid="workbench-project-output"
                :data-linnya-tooltip="output.title"
                data-linnya-tooltip-truncated-only
                @click="openDocument(output.document_node_id, output.title)"
              >
                <MiddleTruncateText class="workbench-project-panel__output-name" :text="stripDocumentExtension(output.title)" />
                <span class="workbench-project-panel__output-time">
                  {{ historyTime(output.at) }}
                </span>
              </button>
            </li>
          </ul>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import {
  WORKBENCH_HEADLINE_MAX_LENGTH,
  type WorkbenchNotice,
  type WorkbenchProject,
  type WorkbenchProjectHealth,
} from '@app/schemas/workbench';
import { errorToString } from '@linnya/foundation';
import { BaseButton, CustomRadio, CustomTextInput, IconButton, MiddleTruncateText, useEscapeLayer } from '@linnya/renderer-ui';
import { CloseIcon, CommentAddIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { stripDocumentExtension } from '../functions/overviewProjection';
import { areRunsUncertain, groupRunsByParent } from '../functions/workbenchProjects';
import { removeProjectStatus, saveProjectStatus } from '../orchestration/saveProjectStatus';
import OverviewStatusBadge from './OverviewStatusBadge.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';
import { useWorkbenchStale } from './useWorkbenchStale';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';
import WorkbenchNoticeList from './WorkbenchNoticeList.vue';
import WorkbenchRunRow from './WorkbenchRunRow.vue';
import WorkbenchTaskCounts from './WorkbenchTaskCounts.vue';

const HEALTH_OPTIONS: readonly WorkbenchProjectHealth[] = ['on_track', 'at_risk', 'off_track'];

const props = defineProps<{
  readonly project: WorkbenchProject;
}>();

const emit = defineEmits<{
  close: [];
  open: [target: WorkbenchTarget];
  'choose-progress': [project: WorkbenchProject];
  'clear-progress': [project: WorkbenchProject];
}>();

defineSlots<{
  excerpt?: (props: { markdown: string }) => unknown;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const { agentName } = useWorkbenchPresentation();
const unavailable = useWorkbenchUnavailable();
const stale = useWorkbenchStale();

const headlineInputId = useId();
const headlineInput = useTemplateRef<{ focus?: () => void }>('headlineInput');

const editingStatus = ref(false);
const savingStatus = ref(false);
const statusError = ref<string | null>(null);
const draftHealth = ref<WorkbenchProjectHealth>('on_track');
const draftHeadline = ref('');

const trimmedHeadlineLength = computed(() => draftHeadline.value.trim().length);
const canSubmitStatus = computed(() => (
  !savingStatus.value
  && trimmedHeadlineLength.value > 0
  && trimmedHeadlineLength.value <= WORKBENCH_HEADLINE_MAX_LENGTH
));

const statusAttribution = computed(() => {
  const status = props.project.status;
  if (!status) return '';
  return workbenchMessage(
    status.updated_by === 'agent' ? 'workbench.status.writtenByAgent' : 'workbench.status.writtenByUser',
    { time: historyTime(status.updated_at) },
  );
});

const runGroups = computed(() => groupRunsByParent(props.project.running));
const runsUncertain = computed(() => areRunsUncertain(unavailable.value, stale.value));
const progressUnavailable = computed(() => stale.value || unavailable.value.includes('progress'));

watch(() => props.project.project_id, () => {
  editingStatus.value = false;
  statusError.value = null;
});

function handleHeadlineInput(value: string): void {
  draftHeadline.value = value.replace(/[\r\n]+/gu, ' ').slice(0, WORKBENCH_HEADLINE_MAX_LENGTH);
}

async function startEditStatus(): Promise<void> {
  draftHealth.value = props.project.status?.health ?? 'on_track';
  draftHeadline.value = props.project.status?.headline ?? '';
  statusError.value = null;
  editingStatus.value = true;
  await nextTick();
  headlineInput.value?.focus?.();
}

function cancelEditStatus(): void {
  if (savingStatus.value) return;
  editingStatus.value = false;
  statusError.value = null;
}

async function handleSaveStatus(): Promise<void> {
  if (!canSubmitStatus.value) return;
  savingStatus.value = true;
  statusError.value = null;
  try {
    await saveProjectStatus(props.project.project_id, {
      health: draftHealth.value,
      headline: draftHeadline.value.trim(),
    });
    editingStatus.value = false;
  } catch (error: unknown) {
    statusError.value = workbenchMessage('workbench.status.saveFailed', { reason: errorToString(error) });
  } finally {
    savingStatus.value = false;
  }
}

async function handleClearStatus(): Promise<void> {
  if (savingStatus.value) return;
  savingStatus.value = true;
  statusError.value = null;
  try {
    await removeProjectStatus(props.project.project_id);
    editingStatus.value = false;
  } catch (error: unknown) {
    statusError.value = workbenchMessage('workbench.status.clearFailed', { reason: errorToString(error) });
  } finally {
    savingStatus.value = false;
  }
}

useEscapeLayer({
  active: () => editingStatus.value,
  onEscape: cancelEditStatus,
});

function openConversation(conversationId: string): void {
  emit('open', { kind: 'conversation', projectId: props.project.project_id, conversationId });
}

function openDocument(documentId: string, title: string): void {
  emit('open', { kind: 'document', projectId: props.project.project_id, documentId, title });
}

function openNotice(notice: WorkbenchNotice): void {
  if (notice.scheduled_task_id) {
    emit('open', {
      kind: 'scheduled-task',
      projectId: props.project.project_id,
      scheduledTaskId: notice.scheduled_task_id,
    });
    return;
  }
  if (notice.conversation_id) {
    openConversation(notice.conversation_id);
  }
}
</script>
