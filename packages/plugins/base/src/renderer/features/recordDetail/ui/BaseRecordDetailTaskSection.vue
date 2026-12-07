<script setup lang="ts">
import {
  BaseButton,
  CustomTextarea,
  DETAIL_PANE_CLASSES,
  IconButton,
} from '@linnya/renderer-ui';
import { ClockIcon, CloseIcon, DocumentPersonIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch } from 'vue';
import {
  defaultTaskTranslate,
  formatTaskLastActivity,
  formatTaskMessage,
  sortAndSliceTaskNotes,
  type BaseGridTaskNoteEntry,
  type BaseGridTaskRowState,
  type GridTaskNotice,
  type GridTranslateFn,
  type TaskMessageKey,
} from '../../grid';

const props = withDefaults(
  defineProps<{
    state: BaseGridTaskRowState;
    notes?: readonly BaseGridTaskNoteEntry[];
    busy?: boolean;
    notice?: GridTaskNotice | null;
    submitReturn?: (note: string) => Promise<boolean>;
    translate?: GridTranslateFn;
  }>(),
  {
    notes: () => [],
    busy: false,
    notice: null,
    submitReturn: undefined,
    translate: defaultTaskTranslate,
  }
);

const emit = defineEmits<{
  approve: [];
  requestReclaim: [];
  clearNotice: [];
}>();

const returnFormOpen = ref(false);
const returnDraft = ref('');
const returnFormRef = ref<HTMLElement | null>(null);
const notesExpanded = ref(false);

watch(
  () => props.state.rowId,
  () => {
    returnFormOpen.value = false;
    returnDraft.value = '';
    notesExpanded.value = false;
  }
);

const slicedNotes = computed(() => sortAndSliceTaskNotes(props.notes));
const displayedNotes = computed(() =>
  notesExpanded.value ? slicedNotes.value.all : slicedNotes.value.recent
);

watch(
  () => props.state.actions.return?.visible,
  visible => {
    if (!visible) {
      returnFormOpen.value = false;
      returnDraft.value = '';
    }
  }
);

function tTask(
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatTaskMessage(props.translate, key, params);
}

const activityText = computed(() =>
  formatTaskLastActivity(props.state.lastActivityAt, props.translate)
);

const reclaimAction = computed(() => props.state.actions.reclaim);
const approveAction = computed(() => props.state.actions.approve);
const returnAction = computed(() => props.state.actions.return);

const hasAnyHumanAction = computed(() =>
  Boolean(reclaimAction.value?.visible || approveAction.value?.visible || returnAction.value?.visible)
);

// 直接汇总端口返回的不可用原因并去重，界面不自行推断权限或状态机规则。
const visibleDisabledReasons = computed<readonly string[]>(() => {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const act of [approveAction.value, returnAction.value, reclaimAction.value]) {
    const reason = act?.visible && act.disabled ? act.disabledReason?.trim() : '';
    if (reason && !seen.has(reason)) {
      seen.add(reason);
      list.push(reason);
    }
  }
  return list;
});

const canSubmitReturn = computed(
  () =>
    !props.busy &&
    Boolean(returnAction.value?.visible && !returnAction.value.disabled) &&
    returnDraft.value.trim().length > 0
);

function openReturnForm(): void {
  if (props.busy || !returnAction.value?.visible || returnAction.value.disabled) return;
  returnFormOpen.value = true;
  void nextTick(() => {
    returnFormRef.value?.querySelector<HTMLTextAreaElement>('textarea')?.focus({
      preventScroll: true,
    });
  });
}

function cancelReturnForm(): void {
  returnFormOpen.value = false;
  returnDraft.value = '';
}

async function confirmReturn(): Promise<void> {
  if (!canSubmitReturn.value || !props.submitReturn) return;
  const note = returnDraft.value.trim();
  const ok = await props.submitReturn(note);
  if (ok) {
    returnFormOpen.value = false;
    returnDraft.value = '';
  }
}

function handleReturnKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canSubmitReturn.value) {
    event.preventDefault();
    void confirmReturn();
  }
}
</script>

<template>
  <section :class="DETAIL_PANE_CLASSES.section" data-detail-section="task">
    <h3 :class="DETAIL_PANE_CLASSES.label">
      {{ tTask('base.grid.task.sectionTitle') }}
    </h3>

    <div class="base-detail-task">
      <div class="base-detail-task__facts">
        <div class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            {{ tTask('base.grid.task.claimantLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-claimant="true">
            <DocumentPersonIcon class="base-grid-task__icon" aria-hidden="true" />
            <span>{{ state.claimantLabel ?? tTask('base.grid.task.unclaimed') }}</span>
          </span>
        </div>
        <div class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            {{ tTask('base.grid.task.lastActivityLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-activity="true">
            <ClockIcon class="base-grid-task__icon" aria-hidden="true" />
            <span>{{ activityText }}</span>
          </span>
        </div>
      </div>

      <p
        v-if="state.claimedByOther && state.claimantLabel"
        class="base-detail-task__other-banner"
        role="status"
        data-detail-task-claimed-other="true"
      >
        {{ tTask('base.grid.task.claimedByOther', { claimant: state.claimantLabel }) }}
      </p>

      <div
        v-if="notice"
        class="base-detail-task__error"
        role="alert"
        data-detail-task-notice="true"
      >
        <span>{{ notice.text }}</span>
        <IconButton
          size="xs"
          variant="ghost"
          :label="tTask('base.grid.task.clearNoticeAria')"
          @click="emit('clearNotice')"
        >
          <CloseIcon />
        </IconButton>
      </div>

      <div v-if="hasAnyHumanAction" class="base-detail-task__actions">
        <span
          v-if="approveAction?.visible"
          class="base-grid-task__action-wrap"
          :data-linnya-tooltip="approveAction.disabled ? approveAction.disabledReason : undefined"
        >
          <BaseButton
            size="sm"
            variant="primary"
            :disabled="busy || approveAction.disabled"
            data-detail-task-action="approve"
            @click="emit('approve')"
          >
            {{ tTask('base.grid.task.actionApprove') }}
          </BaseButton>
        </span>
        <span
          v-if="returnAction?.visible"
          class="base-grid-task__action-wrap"
          :data-linnya-tooltip="returnAction.disabled ? returnAction.disabledReason : undefined"
        >
          <BaseButton
            size="sm"
            variant="secondary"
            :disabled="busy || returnAction.disabled"
            data-detail-task-action="return"
            @click="openReturnForm"
          >
            {{ tTask('base.grid.task.actionReturn') }}
          </BaseButton>
        </span>
        <span
          v-if="reclaimAction?.visible"
          class="base-grid-task__action-wrap"
          :data-linnya-tooltip="reclaimAction.disabled ? reclaimAction.disabledReason : undefined"
        >
          <BaseButton
            size="sm"
            variant="ghost"
            tone="danger"
            :disabled="busy || reclaimAction.disabled"
            data-detail-task-action="reclaim"
            @click="emit('requestReclaim')"
          >
            {{ tTask('base.grid.task.actionReclaim') }}
          </BaseButton>
        </span>
      </div>

      <p
        v-for="reason in visibleDisabledReasons"
        :key="reason"
        class="base-detail-task__disabled-reason"
        data-detail-task-disabled-reason="true"
      >
        {{ reason }}
      </p>

      <div
        v-if="returnFormOpen && returnAction?.visible && !returnAction.disabled"
        ref="returnFormRef"
        class="base-detail-task__return-form"
        data-detail-task-return-form="true"
      >
        <label class="base-detail-task__return-label">
          {{ tTask('base.grid.task.returnNoteLabel') }}
        </label>
        <CustomTextarea
          size="compact"
          :rows="2"
          :auto-grow="true"
          :model-value="returnDraft"
          :placeholder="tTask('base.grid.task.returnNotePlaceholder')"
          :disabled="busy"
          data-detail-task-return-input="true"
          @update:model-value="returnDraft = $event"
          @keydown="handleReturnKeydown"
        />
        <p class="base-detail-task__return-hint">
          {{ tTask('base.grid.task.returnNoteHint') }}
        </p>
        <div class="base-detail-task__return-actions">
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="busy"
            data-detail-task-return-cancel="true"
            @click="cancelReturnForm"
          >
            {{ tTask('base.grid.task.cancel') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="primary"
            :disabled="!canSubmitReturn"
            data-detail-task-return-submit="true"
            @click="() => void confirmReturn()"
          >
            {{ tTask('base.grid.task.returnConfirm') }}
          </BaseButton>
        </div>
      </div>

      <div
        v-if="slicedNotes.all.length > 0"
        class="base-detail-task__notes"
        data-detail-task-notes="true"
      >
        <div class="base-detail-task__notes-head">
          <span class="base-detail-task__notes-heading">
            {{ tTask('base.grid.task.notesHeading') }}
          </span>
          <span class="base-detail-task__notes-count">{{ slicedNotes.all.length }}</span>
        </div>
        <ul class="base-detail-task__notes-list">
          <li
            v-for="entry in displayedNotes"
            :key="entry.id"
            class="base-detail-task__note-item"
            data-detail-task-note-item="true"
            :data-detail-task-note-kind="entry.kind"
          >
            <div class="base-detail-task__note-meta">
              <span
                class="base-detail-task__note-badge"
                :class="
                  entry.kind === 'return'
                    ? 'base-detail-task__note-badge--return'
                    : 'base-detail-task__note-badge--submit'
                "
              >
                {{
                  entry.kind === 'return'
                    ? tTask('base.grid.task.noteKindReturn')
                    : tTask('base.grid.task.noteKindSubmit')
                }}
              </span>
              <span v-if="entry.authorLabel" class="base-detail-task__note-author">
                {{ entry.authorLabel }}
              </span>
              <span v-if="entry.createdAt !== null" class="base-detail-task__note-time">
                {{ formatTaskLastActivity(entry.createdAt, translate) }}
              </span>
            </div>
            <p class="base-detail-task__note-body">{{ entry.note }}</p>
          </li>
        </ul>
        <BaseButton
          v-if="slicedNotes.hiddenCount > 0"
          size="sm"
          variant="ghost"
          class="base-detail-task__notes-toggle"
          data-detail-task-notes-toggle="true"
          @click="notesExpanded = !notesExpanded"
        >
          {{
            notesExpanded
              ? tTask('base.grid.task.notesCollapse')
              : tTask('base.grid.task.notesExpandMore', { count: slicedNotes.hiddenCount })
          }}
        </BaseButton>
      </div>
    </div>
  </section>
</template>
