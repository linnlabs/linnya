<!--
  原地展开的待办处理面板：五种待办统一顺序——先一行类型、项目、等待时间，再是标题（决策卡内部自带标题不重复）。
  处理完停在原件上说明结果，由用户点“下一件”。自动换成下一件时，它的说明会被当成对刚才提交的回应。
  别处已处理的待办同样不会突然跳走，而是保留标题并提示“这件事已经处理了”。
-->
<template>
  <section
    class="workbench-panel workbench-review"
    data-testid="workbench-need-panel"
    :data-need-kind="item.need.kind"
    :data-need-key="item.key"
  >
    <header class="workbench-panel__header">
      <div class="workbench-review__nav">
        <template v-if="index >= 0 && !settled">
          <span class="workbench-review__counter" data-testid="workbench-need-counter">
            {{ workbenchMessage('workbench.needs.counter', { current: index + 1, total }) }}
          </span>
          <div class="workbench-review__arrows">
            <IconButton
              size="sm"
              variant="ghost"
              :label="workbenchMessage('workbench.needs.prev')"
              :disabled="index <= 0"
              data-testid="workbench-need-prev"
              @click="emit('prev')"
            >
              <ChevronIcon direction="up" />
            </IconButton>
            <IconButton
              size="sm"
              variant="ghost"
              :label="workbenchMessage('workbench.needs.next')"
              :disabled="index >= total - 1"
              data-testid="workbench-need-next"
              @click="emit('next')"
            >
              <ChevronIcon direction="down" />
            </IconButton>
          </div>
        </template>
      </div>

      <div class="workbench-panel__header-actions">
        <BaseButton
          v-if="(index >= 0 || settled) && !openIsPrimary"
          variant="plain"
          size="sm"
          data-testid="workbench-need-open-origin"
          @click="emit('open', item.openTarget)"
        >
          {{ item.openActionLabel }}
        </BaseButton>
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

    <div class="workbench-review__body">
      <!-- 来源本次不可用时，不能把条目消失当作在别处处理过。 -->
      <div v-if="index < 0 && !settled" class="workbench-review__content" :data-testid="unread ? 'workbench-need-unread' : 'workbench-need-handled'">
        <p class="workbench-review__meta">
          <span :class="{ 'workbench-review__blocking': item.group === 'blocking' }">{{ item.groupLabel }}</span>
          <span class="workbench-sep" aria-hidden="true">·</span>
          <span>{{ item.projectName }}</span>
        </p>
        <h3 class="workbench-review__title">{{ item.title }}</h3>
        <p class="workbench-review__handled-note" role="status">
          {{ workbenchMessage(unread ? 'workbench.needs.sourceUnread' : 'workbench.needs.handledElsewhere') }}
        </p>
        <OverviewNeedNextActions :has-next="hasNext" @close="emit('close')" @next="emit('next-available')" />
      </div>

      <div v-else class="workbench-review__content">
        <p class="workbench-review__meta" data-testid="workbench-need-meta">
          <template v-if="!settled">
            <span :class="{ 'workbench-review__blocking': item.group === 'blocking' }">{{ item.groupLabel }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
          </template>
          <span>{{ item.projectName }}</span>
          <template v-if="item.proposer">
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span data-testid="workbench-need-proposer">{{ workbenchMessage('workbench.needs.proposedBy', { agent: item.proposer }) }}</span>
          </template>
          <template v-if="!settled">
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
          </template>
        </p>

        <!-- 决策（决策卡内部已有标题，外面不重复） -->
        <div
          v-if="item.need.kind === 'decision'"
          class="workbench-review__decision-host"
          data-testid="workbench-decision"
        >
          <slot name="decision" :card="item.need.card" :on-answered="() => completeItem('workbench.needs.submitted')" />
        </div>

        <!-- 决策卡自己会写选了什么、对方读到没有，其余几种在这里写结果 -->
        <template v-else-if="settled">
          <h3 class="workbench-review__title">{{ item.title }}</h3>
          <p class="workbench-review__handled-note" role="status">{{ workbenchMessage(settled) }}</p>
        </template>

        <!-- 提问 -->
        <template v-else-if="item.need.kind === 'question'">
          <div v-if="item.need.question_count !== null" data-testid="workbench-question">
            <slot name="question" :item="item" :on-completed="() => completeItem('workbench.needs.submitted')" />
          </div>
          <template v-else>
            <h3 class="workbench-review__title" data-testid="workbench-question-external">{{ item.title }}</h3>
            <p class="workbench-review__prose">{{ workbenchMessage('workbench.needs.questionOpenHint') }}</p>
            <div class="workbench-review__actions">
              <BaseButton variant="primary" size="md" @click="emit('open', item.openTarget)">
                {{ workbenchMessage('workbench.needs.openConversationToHandle') }}
              </BaseButton>
            </div>
          </template>
        </template>

        <!-- 命令审批 -->
        <template v-else-if="item.need.kind === 'approval'">
          <h3 class="workbench-review__title">{{ item.title }}</h3>
          <div data-testid="workbench-approval">
            <slot name="approval" :item="item" :on-completed="() => completeItem('workbench.needs.submitted')" />
          </div>
        </template>

        <!-- 待审核任务 -->
        <template v-else-if="item.need.kind === 'task' && item.need.cause === 'review'">
          <div class="workbench-review__content" data-testid="workbench-task-review">
            <h3 class="workbench-review__title">{{ item.title }}</h3>

            <div class="workbench-review__prose">
              {{ item.need.note ?? workbenchMessage('workbench.needs.reviewDefaultNote') }}
            </div>

            <div v-if="item.need.deliverables.length > 0" class="workbench-review__deliverables">
              <div class="workbench-review__deliverables-label">
                {{ workbenchMessage('workbench.needs.deliverablesTitle') }}
              </div>
              <div
                class="workbench-review__deliverables-grid"
                :class="{ 'is-single': visibleDeliverables.length === 1 }"
              >
                <div
                  v-for="doc in visibleDeliverables"
                  :key="doc.document_node_id"
                  class="workbench-review__deliverable-card"
                  data-testid="workbench-deliverable"
                >
                  <OverviewOutputThumb
                    :project-id="item.projectId"
                    :document-id="doc.document_node_id"
                    :document-type="doc.document_type"
                    :title="stripDocumentExtension(doc.title)"
                    @open="openDeliverable(doc.document_node_id, doc.title)"
                  >
                    <template #preview="slotProps">
                      <slot name="preview" v-bind="slotProps" />
                    </template>
                  </OverviewOutputThumb>
                  <div class="workbench-review__deliverable-bar">
                    <MiddleTruncateText
                      class="workbench-review__deliverable-name"
                      :text="stripDocumentExtension(doc.title)"
                      :data-linnya-tooltip="doc.title"
                      data-linnya-tooltip-truncated-only
                    />
                    <BaseButton
                      class="workbench-review__deliverable-open"
                      variant="plain"
                      size="sm"
                      @click="openDeliverable(doc.document_node_id, doc.title)"
                    >
                      {{ workbenchMessage('workbench.open') }}
                    </BaseButton>
                  </div>
                </div>
              </div>
              <p v-if="extraDeliverablesCount > 0" class="workbench-review__deliverables-more">
                {{ workbenchMessage('workbench.needs.deliverablesMore', { count: extraDeliverablesCount }) }}
              </p>
            </div>

            <p
              v-if="reviewError"
              class="workbench-panel__error"
              role="alert"
              data-testid="workbench-review-error"
            >
              {{ reviewError }}
            </p>

            <div v-if="returnDraft.open" class="workbench-review__return-box">
              <CustomTextarea
                ref="returnTextarea"
                size="compact"
                :model-value="returnDraft.note"
                :disabled="submitting"
                :rows="3"
                auto-grow
                :placeholder="workbenchMessage('workbench.needs.reviewReturnPlaceholder')"
                :aria-label="workbenchMessage('workbench.needs.reviewReturnLabel')"
                data-testid="workbench-return-note"
                @update:model-value="updateReturnNote"
              />
              <div class="workbench-review__actions">
                <BaseButton
                  variant="plain"
                  size="md"
                  :disabled="submitting"
                  data-testid="workbench-return-cancel"
                  @click="cancelReturn"
                >
                  {{ workbenchMessage('workbench.cancel') }}
                </BaseButton>
                <BaseButton
                  variant="primary"
                  size="md"
                  :disabled="submitting || returnDraft.note.trim().length === 0"
                  data-testid="workbench-return-submit"
                  @click="handleReturn"
                >
                  {{ workbenchMessage('workbench.needs.reviewConfirmReturn') }}
                </BaseButton>
              </div>
            </div>

            <div v-else class="workbench-review__actions">
              <BaseButton
                variant="secondary"
                size="md"
                :disabled="submitting"
                data-testid="workbench-return-open"
                @click="openReturn"
              >
                {{ workbenchMessage('workbench.needs.reviewReturn') }}
              </BaseButton>
              <BaseButton
                variant="primary"
                size="md"
                :disabled="submitting"
                data-testid="workbench-approve-submit"
                @click="handleApprove"
              >
                {{ workbenchMessage('workbench.needs.reviewApprove') }}
              </BaseButton>
            </div>
          </div>
        </template>

        <!-- 被退回 / 无人接手 -->
        <template v-else>
          <div class="workbench-review__content" data-testid="workbench-task-handoff">
            <h3 class="workbench-review__title">{{ item.title }}</h3>
            <div class="workbench-review__prose">
              {{ item.need.note ?? workbenchMessage(
                item.need.cause === 'unclaimed'
                  ? 'workbench.needs.unclaimedDefaultNote'
                  : 'workbench.needs.returnedDefaultNote',
              ) }}
            </div>
            <div class="workbench-review__actions">
              <BaseButton variant="primary" size="md" @click="emit('open', item.openTarget)">
                {{ workbenchMessage('workbench.needs.openTask') }}
              </BaseButton>
            </div>
          </div>
        </template>

        <OverviewNeedNextActions
          v-if="settled"
          focus-on-mount
          :has-next="hasNext"
          @close="emit('close')"
          @next="emit('next-available')"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import { BaseButton, CustomTextarea, IconButton, MiddleTruncateText } from '@linnya/renderer-ui';
import { ChevronIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchMessageKey } from '../definitions/workbenchMessages';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import { stripDocumentExtension } from '../functions/overviewProjection';
import { isNeedSourceMissing } from '../functions/workbenchProjects';
import { approveWorkbenchTask, returnWorkbenchTask } from '../orchestration/submitTaskReview';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewNeedNextActions from './OverviewNeedNextActions.vue';
import OverviewOutputThumb from './OverviewOutputThumb.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';

const MAX_VISIBLE_DELIVERABLES = 3;

const props = defineProps<{
  readonly item: OverviewNeedItem;
  readonly index: number;
  readonly total: number;
  /** 处理成功后重读汇总。 */
  readonly complete: () => void;
}>();

const emit = defineEmits<{
  prev: [];
  next: [];
  'next-available': [];
  close: [];
  open: [target: WorkbenchTarget];
}>();

defineSlots<OverviewNeedSlots>();

const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const unavailable = useWorkbenchUnavailable();
const unread = computed(() => isNeedSourceMissing(props.item.need, unavailable.value));
const returnTextarea = useTemplateRef<{ focus?: () => void }>('returnTextarea');

const submitting = ref(false);
const reviewError = ref<string | null>(null);
const key = props.item.key;
/** 这件事刚在这个面板里处理完，值是结果的说法。汇总随后会移走原件，面板留到用户点“下一件”。 */
const settled = ref<WorkbenchMessageKey | null>(null);
const hasNext = computed(() => props.total > (props.index >= 0 ? 1 : 0));

// 面板按条目重建。切走后 Vue 不再转发旧实例的事件，回执仍要直接通知汇总刷新。
function completeItem(result: WorkbenchMessageKey): void {
  settled.value = result;
  props.complete();
}

/** 只能去原处处理的事项，正文里的主按钮就是“打开”，顶部不再重复一个。 */
const openIsPrimary = computed(() => {
  const need = props.item.need;
  if (need.kind === 'question') return need.question_count === null;
  return need.kind === 'task' && need.cause !== 'review';
});

const returnDraft = computed(() => view.readTaskReturnDraft(key));

const visibleDeliverables = computed(() => (
  props.item.need.kind === 'task'
    ? props.item.need.deliverables.slice(0, MAX_VISIBLE_DELIVERABLES)
    : []
));

const extraDeliverablesCount = computed(() => (
  props.item.need.kind === 'task'
    ? Math.max(0, props.item.need.deliverables.length - MAX_VISIBLE_DELIVERABLES)
    : 0
));

function updateReturnNote(note: string): void {
  view.writeTaskReturnDraft(key, {
    ...returnDraft.value,
    open: true,
    note,
  });
}

async function openReturn(): Promise<void> {
  reviewError.value = null;
  view.writeTaskReturnDraft(key, {
    ...returnDraft.value,
    open: true,
  });
  await nextTick();
  returnTextarea.value?.focus?.();
}

function cancelReturn(): void {
  if (submitting.value) return;
  reviewError.value = null;
  view.writeTaskReturnDraft(key, {
    ...returnDraft.value,
    open: false,
  });
}

function openDeliverable(documentId: string, title: string): void {
  emit('open', {
    kind: 'document',
    projectId: props.item.projectId,
    documentId,
    title,
  });
}

async function handleApprove(): Promise<void> {
  if (submitting.value || props.item.need.kind !== 'task') return;
  submitting.value = true;
  reviewError.value = null;
  try {
    const result = await approveWorkbenchTask(key, props.item.projectId, props.item.need);
    if (result.outcome === 'ok') {
      completeItem('workbench.handled.approved');
      return;
    }
    if (result.outcome === 'conflict') {
      reviewError.value = workbenchMessage('workbench.needs.conflict');
      return;
    }
    reviewError.value = workbenchMessage('workbench.needs.submitFailed', { reason: result.reason });
  } finally {
    submitting.value = false;
  }
}

async function handleReturn(): Promise<void> {
  if (submitting.value || props.item.need.kind !== 'task') return;
  if (returnDraft.value.note.trim().length === 0) return;
  submitting.value = true;
  reviewError.value = null;
  try {
    const result = await returnWorkbenchTask(
      key,
      props.item.projectId,
      props.item.need,
      returnDraft.value.note,
    );
    if (result.outcome === 'ok') {
      completeItem('workbench.handled.returned');
      return;
    }
    if (result.outcome === 'conflict') {
      reviewError.value = workbenchMessage('workbench.needs.conflict');
      return;
    }
    reviewError.value = workbenchMessage('workbench.needs.submitFailed', { reason: result.reason });
  } finally {
    submitting.value = false;
  }
}
</script>
