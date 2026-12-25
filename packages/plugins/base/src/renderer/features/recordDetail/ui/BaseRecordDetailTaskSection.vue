<script setup lang="ts">
import {
  BaseButton,
  CustomTextarea,
  DETAIL_PANE_CLASSES,
  IconButton,
  LinkButton,
} from '@linnya/renderer-ui';
import { ClockIcon, CloseIcon, LinnyaIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch } from 'vue';
import { titlesOfChangedOutputs } from '../functions/changedOutputTitles';
import BaseRecordDetailTaskNoteList from './BaseRecordDetailTaskNoteList.vue';
import {
  agentLabelBesideConversation,
  defaultTaskTranslate,
  formatTaskLastActivity,
  formatTaskMessage,
  handlerAgentLabel,
  splitHandoffNotes,
  type BaseGridTaskNoteEntry,
  type BaseGridTaskRowState,
  type GridTaskNotice,
  type GridTranslateFn,
  type TaskMessageKey,
} from '../../grid';

const props = withDefaults(
  defineProps<{
    state: BaseGridTaskRowState;
    /** 本条记录关系列里各文档的显示标题；交付后有修改的提示靠它说清是哪份文档。 */
    documentTitles?: ReadonlyMap<string, string>;
    notes?: readonly BaseGridTaskNoteEntry[];
    busy?: boolean;
    notice?: GridTaskNotice | null;
    submitReturn?: (note: string) => Promise<boolean>;
    /** 带审核意见通过；意见可以为空，未提供时不出“填写意见并通过”。 */
    submitApprove?: (note: string) => Promise<boolean>;
    /** 打开领取或交付这条任务的对话；未提供时只显示对话名。 */
    openConversation?: (conversationId: string) => Promise<void>;
    translate?: GridTranslateFn;
  }>(),
  {
    documentTitles: () => new Map(),
    notes: () => [],
    busy: false,
    notice: null,
    submitReturn: undefined,
    submitApprove: undefined,
    openConversation: undefined,
    translate: defaultTaskTranslate,
  }
);

const emit = defineEmits<{
  approve: [];
  requestReclaim: [];
  requestCancel: [];
  clearNotice: [];
}>();

const returnFormOpen = ref(false);
const returnDraft = ref('');
const returnFormRef = ref<HTMLElement | null>(null);
const approveFormOpen = ref(false);
const approveDraft = ref('');
const approveFormRef = ref<HTMLElement | null>(null);

watch(
  () => props.state.rowId,
  () => {
    returnFormOpen.value = false;
    returnDraft.value = '';
    approveFormOpen.value = false;
    approveDraft.value = '';
  }
);

const noteGroups = computed(() => splitHandoffNotes(props.notes));

watch(
  () => props.state.actions.return?.visible,
  visible => {
    if (!visible) {
      returnFormOpen.value = false;
      returnDraft.value = '';
    }
  }
);

watch(
  () => props.state.actions.approve?.visible,
  visible => {
    if (!visible) {
      approveFormOpen.value = false;
      approveDraft.value = '';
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

// 改过的文档名都取得到时点名，取不到（产出列没读到等）才退回不带名字的泛称。
const outputChangedText = computed(() => {
  const changedIds = props.state.reviewOutputs?.changedDocumentIds ?? [];
  if (changedIds.length === 0) return '';
  const titles = titlesOfChangedOutputs(changedIds, props.documentTitles);
  if (!titles) return tTask('base.grid.task.outputChangedHint');
  const names = titles
    .map(name => tTask('base.grid.task.outputDocumentName', { name }))
    .join(tTask('base.grid.task.outputDocumentSeparator'));
  return tTask('base.grid.task.outputChangedHintNamed', { names });
});

const handler = computed(() => props.state.handler ?? null);
const handlerConversation = computed(() =>
  handler.value
    ? (handler.value.conversationTitle ?? tTask('base.grid.task.untitledConversation'))
    : ''
);
const handlerAgent = computed(() =>
  agentLabelBesideConversation(handlerAgentLabel(handler.value, props.translate), handler.value?.conversationTitle)
);
const handlerTime = computed(() =>
  handler.value ? formatTaskLastActivity(handler.value.at, props.translate) : ''
);

const reclaimAction = computed(() => props.state.actions.reclaim);
const cancelAction = computed(() => props.state.actions.cancel);
const approveAction = computed(() => props.state.actions.approve);
const returnAction = computed(() => props.state.actions.return);

const hasAnyHumanAction = computed(() =>
  Boolean(
    reclaimAction.value?.visible ||
      cancelAction.value?.visible ||
      approveAction.value?.visible ||
      returnAction.value?.visible
  )
);

// 直接汇总端口返回的不可用原因并去重，界面不自行推断权限或状态机规则。
const visibleDisabledReasons = computed<readonly string[]>(() => {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const act of [approveAction.value, returnAction.value, reclaimAction.value, cancelAction.value]) {
    const reason = act?.visible && act.disabled ? act.disabledReason?.trim() : '';
    if (reason && !seen.has(reason)) {
      seen.add(reason);
      list.push(reason);
    }
  }
  return list;
});

const returnFormVisible = computed(() =>
  Boolean(returnFormOpen.value && returnAction.value?.visible && !returnAction.value.disabled)
);

const approveFormVisible = computed(() =>
  Boolean(
    approveFormOpen.value &&
      props.submitApprove &&
      approveAction.value?.visible &&
      !approveAction.value.disabled
  )
);

const canSubmitApprove = computed(
  () => !props.busy && Boolean(approveAction.value?.visible && !approveAction.value.disabled)
);

const canSubmitReturn = computed(
  () =>
    !props.busy &&
    Boolean(returnAction.value?.visible && !returnAction.value.disabled) &&
    returnDraft.value.trim().length > 0
);

// 两个表单同一时间只开一个：意见写在哪张表单里，就随哪个动作提交。
function openApproveForm(): void {
  if (props.busy || !approveAction.value?.visible || approveAction.value.disabled) return;
  returnFormOpen.value = false;
  approveFormOpen.value = true;
  void nextTick(() => {
    approveFormRef.value?.querySelector<HTMLTextAreaElement>('textarea')?.focus({
      preventScroll: true,
    });
  });
}

function cancelApproveForm(): void {
  approveFormOpen.value = false;
  approveDraft.value = '';
}

async function confirmApprove(): Promise<void> {
  if (!canSubmitApprove.value || !props.submitApprove) return;
  const ok = await props.submitApprove(approveDraft.value.trim());
  if (ok) cancelApproveForm();
}

function handleApproveKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canSubmitApprove.value) {
    event.preventDefault();
    void confirmApprove();
  }
}

function openReturnForm(): void {
  if (props.busy || !returnAction.value?.visible || returnAction.value.disabled) return;
  approveFormOpen.value = false;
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
        <template v-if="handler">
          <div class="base-detail-task__fact-row">
            <span class="base-detail-task__fact-label">
              <LinnyaIcon class="base-detail-task__fact-icon" aria-hidden="true" />
              {{
                handler.kind === 'claimed'
                  ? tTask('base.grid.task.claimantLabel')
                  : tTask('base.grid.task.deliveredByLabel')
              }}
            </span>
            <span class="base-detail-task__fact-value" data-detail-task-claimant="true">
              <template v-if="handlerAgent">
                <span>{{ handlerAgent }}</span>
                <span class="base-detail-task__separator" aria-hidden="true">·</span>
              </template>
              <LinkButton
                v-if="openConversation"
                class="base-detail-task__conversation"
                tone="accent"
                underline="hover"
                :data-linnya-tooltip="tTask('base.grid.task.openConversation')"
                data-detail-task-conversation="true"
                @click="openConversation(handler.conversationId)"
              >
                {{ handlerConversation }}
              </LinkButton>
              <span v-else data-detail-task-conversation="true">{{ handlerConversation }}</span>
            </span>
          </div>
          <div v-if="handler.at !== null" class="base-detail-task__fact-row">
            <span class="base-detail-task__fact-label">
              <ClockIcon class="base-detail-task__fact-icon" aria-hidden="true" />
              {{
                handler.kind === 'claimed'
                  ? tTask('base.grid.task.claimedAtLabel')
                  : tTask('base.grid.task.deliveredAtLabel')
              }}
            </span>
            <span class="base-detail-task__fact-value" data-detail-task-handled-at="true">
              <span>{{ handlerTime }}</span>
            </span>
          </div>
        </template>
        <div v-else class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            <LinnyaIcon class="base-detail-task__fact-icon" aria-hidden="true" />
            {{ tTask('base.grid.task.claimantLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-claimant="true">
            <span>{{ state.claimantLabel ?? tTask('base.grid.task.unclaimed') }}</span>
          </span>
        </div>
        <div v-if="!handler || handler.kind === 'claimed'" class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            <ClockIcon class="base-detail-task__fact-icon" aria-hidden="true" />
            {{ tTask('base.grid.task.lastActivityLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-activity="true">
            <span>{{ activityText }}</span>
          </span>
        </div>
      </div>

      <!-- 有经手人时上面的“领取者”一行已经说清是谁，不再重复一条提示。 -->
      <p
        v-if="state.claimedByOther && state.claimantLabel && !handler"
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

      <!--
        不可用原因只在下方列一次（去重），按钮上不再挂同样内容的悬停提示。
        退回或意见表单打开时，表单里的确认是这一区唯一的主操作，上面的“通过”降为次操作。
      -->
      <div v-if="hasAnyHumanAction" class="base-detail-task__actions">
        <BaseButton
          v-if="approveAction?.visible"
          size="sm"
          :variant="returnFormVisible || approveFormVisible ? 'secondary' : 'primary'"
          :disabled="busy || approveAction.disabled"
          data-detail-task-action="approve"
          @click="emit('approve')"
        >
          {{ tTask('base.grid.task.actionApprove') }}
        </BaseButton>
        <BaseButton
          v-if="approveAction?.visible && submitApprove && !approveFormVisible"
          size="sm"
          variant="ghost"
          :disabled="busy || approveAction.disabled"
          data-detail-task-action="approve-with-note"
          @click="openApproveForm"
        >
          {{ tTask('base.grid.task.actionApproveWithNote') }}
        </BaseButton>
        <BaseButton
          v-if="returnAction?.visible"
          size="sm"
          variant="secondary"
          :disabled="busy || returnAction.disabled"
          data-detail-task-action="return"
          @click="openReturnForm"
        >
          {{ tTask('base.grid.task.actionReturn') }}
        </BaseButton>
        <BaseButton
          v-if="reclaimAction?.visible"
          size="sm"
          variant="secondary"
          :disabled="busy || reclaimAction.disabled"
          data-detail-task-action="reclaim"
          @click="emit('requestReclaim')"
        >
          {{ tTask('base.grid.task.actionReclaim') }}
        </BaseButton>
        <BaseButton
          v-if="cancelAction?.visible"
          size="sm"
          variant="ghost"
          tone="danger"
          :disabled="busy || cancelAction.disabled"
          data-detail-task-action="cancel"
          @click="emit('requestCancel')"
        >
          {{ tTask('base.grid.task.actionCancelTask') }}
        </BaseButton>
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
        v-if="approveFormVisible"
        ref="approveFormRef"
        class="base-detail-task__return-form"
        data-detail-task-approve-form="true"
      >
        <label class="base-detail-task__return-label">
          {{ tTask('base.grid.task.approveNoteLabel') }}
        </label>
        <CustomTextarea
          control-class="base-table-text-control"
          size="compact"
          :rows="2"
          :auto-grow="true"
          :model-value="approveDraft"
          :disabled="busy"
          data-detail-task-approve-input="true"
          @update:model-value="approveDraft = $event"
          @keydown="handleApproveKeydown"
        />
        <div class="base-detail-task__return-actions">
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="busy"
            data-detail-task-approve-cancel="true"
            @click="cancelApproveForm"
          >
            {{ tTask('base.grid.task.cancel') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="primary"
            :disabled="!canSubmitApprove"
            data-detail-task-approve-submit="true"
            @click="() => void confirmApprove()"
          >
            {{ tTask('base.grid.task.actionApprove') }}
          </BaseButton>
        </div>
      </div>

      <div
        v-if="returnFormVisible"
        ref="returnFormRef"
        class="base-detail-task__return-form"
        data-detail-task-return-form="true"
      >
        <label class="base-detail-task__return-label">
          {{ tTask('base.grid.task.returnNoteLabel') }}
        </label>
        <CustomTextarea
          control-class="base-table-text-control"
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

      <BaseRecordDetailTaskNoteList
        :heading="tTask('base.grid.task.notesHeading')"
        :notes="noteGroups.review"
        :row-id="state.rowId"
        group="review"
        :translate="translate"
      >
        <template #banner>
          <p v-if="outputChangedText" class="base-detail-task__other-banner" role="status">
            {{ outputChangedText }}
          </p>
        </template>
      </BaseRecordDetailTaskNoteList>
      <BaseRecordDetailTaskNoteList
        :heading="tTask('base.grid.task.handoffNotesHeading')"
        :notes="noteGroups.handoff"
        :row-id="state.rowId"
        group="handoff"
        :translate="translate"
      />
    </div>
  </section>
</template>
