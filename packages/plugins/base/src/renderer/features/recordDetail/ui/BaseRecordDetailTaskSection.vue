<script setup lang="ts">
import {
  BaseButton,
  CustomTextarea,
  DETAIL_PANE_CLASSES,
  IconButton,
} from '@linnya/renderer-ui';
import { ClockIcon, CloseIcon, DocumentPersonIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch } from 'vue';
import { titlesOfChangedOutputs } from '../functions/changedOutputTitles';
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
    /** 本条记录关系列里各文档的显示标题；交付后有修改的提示靠它说清是哪份文档。 */
    documentTitles?: ReadonlyMap<string, string>;
    notes?: readonly BaseGridTaskNoteEntry[];
    busy?: boolean;
    notice?: GridTaskNotice | null;
    /** 提交退回意见或通过意见；成功后表单收起。 */
    submitReview?: (kind: 'return' | 'approve', note: string) => Promise<boolean>;
    /** 打开领取或交付这条任务的对话；未提供时只显示对话名。 */
    openConversation?: (conversationId: string) => Promise<void>;
    translate?: GridTranslateFn;
  }>(),
  {
    documentTitles: () => new Map(),
    notes: () => [],
    busy: false,
    notice: null,
    submitReview: undefined,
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

// 意见表单退回与通过共用：退回必须写意见，通过可以不写。
type ReviewFormKind = 'return' | 'approve';
const reviewFormKind = ref<ReviewFormKind | null>(null);
const returnDraft = ref('');
const returnFormRef = ref<HTMLElement | null>(null);
const notesExpanded = ref(false);

watch(
  () => props.state.rowId,
  () => {
    reviewFormKind.value = null;
    returnDraft.value = '';
    notesExpanded.value = false;
  }
);

const slicedNotes = computed(() => sortAndSliceTaskNotes(props.notes));
const displayedNotes = computed(() =>
  notesExpanded.value ? slicedNotes.value.all : slicedNotes.value.recent
);

// 表单对应的动作不再可见（任务被别人审走了）时收起，不留一个提交必失败的表单。
watch(
  () => [props.state.actions.return?.visible, props.state.actions.approve?.visible],
  ([returnVisible, approveVisible]) => {
    const kind = reviewFormKind.value;
    if ((kind === 'return' && !returnVisible) || (kind === 'approve' && !approveVisible)) {
      reviewFormKind.value = null;
      returnDraft.value = '';
    }
  }
);

const NOTE_KIND_MESSAGE_KEYS = {
  return: 'base.grid.task.noteKindReturn',
  submit: 'base.grid.task.noteKindSubmit',
  approve: 'base.grid.task.noteKindApprove',
} as const satisfies Record<BaseGridTaskNoteEntry['kind'], TaskMessageKey>;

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

function actionUsable(kind: ReviewFormKind): boolean {
  const action = kind === 'return' ? returnAction.value : approveAction.value;
  return Boolean(action?.visible && !action.disabled);
}

const returnFormVisible = computed(
  () => reviewFormKind.value !== null && actionUsable(reviewFormKind.value)
);

const canSubmitReturn = computed(
  () =>
    !props.busy &&
    reviewFormKind.value !== null &&
    actionUsable(reviewFormKind.value) &&
    (reviewFormKind.value === 'approve' || returnDraft.value.trim().length > 0)
);

function openReviewForm(kind: ReviewFormKind): void {
  if (props.busy || !actionUsable(kind)) return;
  // 从退回切到通过时保留已写的文字不合适：两种意见的去向不同，换种类就清空。
  if (reviewFormKind.value !== kind) returnDraft.value = '';
  reviewFormKind.value = kind;
  void nextTick(() => {
    returnFormRef.value?.querySelector<HTMLTextAreaElement>('textarea')?.focus({
      preventScroll: true,
    });
  });
}

function cancelReturnForm(): void {
  reviewFormKind.value = null;
  returnDraft.value = '';
}

async function confirmReturn(): Promise<void> {
  const kind = reviewFormKind.value;
  if (!canSubmitReturn.value || !props.submitReview || kind === null) return;
  const note = returnDraft.value.trim();
  const ok = await props.submitReview(kind, note);
  if (ok) {
    reviewFormKind.value = null;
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
              <DocumentPersonIcon class="base-detail-task__fact-icon" aria-hidden="true" />
              {{
                handler.kind === 'claimed'
                  ? tTask('base.grid.task.claimantLabel')
                  : tTask('base.grid.task.deliveredByLabel')
              }}
            </span>
            <span class="base-detail-task__fact-value" data-detail-task-claimant="true">
              <template v-if="handler.agentLabel">
                <span>{{ handler.agentLabel }}</span>
                <span class="base-detail-task__separator" aria-hidden="true">·</span>
              </template>
              <button
                v-if="openConversation"
                type="button"
                class="base-detail-task__conversation"
                :data-linnya-tooltip="tTask('base.grid.task.openConversation')"
                data-detail-task-conversation="true"
                @click="openConversation(handler.conversationId)"
              >
                {{ handlerConversation }}
              </button>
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
            <DocumentPersonIcon class="base-detail-task__fact-icon" aria-hidden="true" />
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
        退回表单打开时它的“确认退回”是这一区唯一的主操作，“通过”降为次操作。
      -->
      <div v-if="hasAnyHumanAction" class="base-detail-task__actions">
        <BaseButton
          v-if="approveAction?.visible"
          size="sm"
          :variant="returnFormVisible ? 'secondary' : 'primary'"
          :disabled="busy || approveAction.disabled"
          data-detail-task-action="approve"
          @click="emit('approve')"
        >
          {{ tTask('base.grid.task.actionApprove') }}
        </BaseButton>
        <BaseButton
          v-if="approveAction?.visible"
          size="sm"
          variant="ghost"
          :disabled="busy || approveAction.disabled"
          data-detail-task-action="approveWithNote"
          @click="openReviewForm('approve')"
        >
          {{ tTask('base.grid.task.actionApproveWithNote') }}
        </BaseButton>
        <BaseButton
          v-if="returnAction?.visible"
          size="sm"
          variant="secondary"
          :disabled="busy || returnAction.disabled"
          data-detail-task-action="return"
          @click="openReviewForm('return')"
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
        v-if="returnFormVisible"
        ref="returnFormRef"
        class="base-detail-task__return-form"
        data-detail-task-return-form="true"
        :data-detail-task-review-kind="reviewFormKind"
      >
        <label class="base-detail-task__return-label">
          {{
            tTask(
              reviewFormKind === 'approve'
                ? 'base.grid.task.approveNoteLabel'
                : 'base.grid.task.returnNoteLabel'
            )
          }}
        </label>
        <CustomTextarea
          control-class="base-table-text-control"
          size="compact"
          :rows="2"
          :auto-grow="true"
          :model-value="returnDraft"
          :placeholder="
            tTask(
              reviewFormKind === 'approve'
                ? 'base.grid.task.approveNotePlaceholder'
                : 'base.grid.task.returnNotePlaceholder'
            )
          "
          :disabled="busy"
          data-detail-task-return-input="true"
          @update:model-value="returnDraft = $event"
          @keydown="handleReturnKeydown"
        />
        <p class="base-detail-task__return-hint">
          {{
            tTask(
              reviewFormKind === 'approve'
                ? 'base.grid.task.approveNoteHint'
                : 'base.grid.task.returnNoteHint'
            )
          }}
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
            {{
              tTask(
                reviewFormKind === 'approve'
                  ? 'base.grid.task.actionApprove'
                  : 'base.grid.task.returnConfirm'
              )
            }}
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
        <p v-if="outputChangedText" class="base-detail-task__other-banner" role="status">
          {{ outputChangedText }}
        </p>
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
                :class="`base-detail-task__note-badge--${entry.kind}`"
              >
                {{ tTask(NOTE_KIND_MESSAGE_KEYS[entry.kind]) }}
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
