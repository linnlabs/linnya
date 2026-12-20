<!--
  左栏原地展开的待办处理面板：决策、提问、命令审批、待审核任务、退回/无人接手任务均在此处理或打开。
  别处已处理的待办不会突然跳走，而是保留标题并提示“这件事已经处理了”。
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
        <template v-if="!handledElsewhere && index >= 0">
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
              <ChevronIcon direction="left" />
            </IconButton>
            <IconButton
              size="sm"
              variant="ghost"
              :label="workbenchMessage('workbench.needs.next')"
              :disabled="index >= total - 1"
              data-testid="workbench-need-next"
              @click="emit('next')"
            >
              <ChevronIcon direction="right" />
            </IconButton>
          </div>
        </template>
      </div>

      <div class="workbench-panel__header-actions">
        <BaseButton
          v-if="!handledElsewhere"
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
      <!-- 别处已处理 -->
      <div v-if="handledElsewhere" class="workbench-review__content" data-testid="workbench-need-handled">
        <h3 class="workbench-review__title">{{ item.title }}</h3>
        <p class="workbench-review__meta">
          <span>{{ item.projectName }}</span>
        </p>
        <p class="workbench-review__handled-note" role="status">
          {{ workbenchMessage('workbench.needs.handledElsewhere') }}
        </p>
        <div class="workbench-review__actions">
          <BaseButton variant="plain" size="md" @click="emit('close')">
            {{ workbenchMessage('workbench.backToOverview') }}
          </BaseButton>
          <BaseButton v-if="total > 0" variant="primary" size="md" @click="emit('next-available')">
            {{ workbenchMessage('workbench.needs.next') }}
          </BaseButton>
        </div>
      </div>

      <!-- 决策 -->
      <template v-else-if="item.need.kind === 'decision'">
        <p class="workbench-review__meta workbench-review__meta--spaced">
          <span>{{ item.projectName }}</span>
          <span class="workbench-sep" aria-hidden="true">·</span>
          <span>{{ item.waitingText }}</span>
        </p>
        <div class="workbench-review__decision-host" data-testid="workbench-decision">
          <slot name="decision" :card="item.need.card" :on-answered="() => emit('completed', item.key)" />
        </div>
      </template>

      <!-- 提问 -->
      <template v-else-if="item.need.kind === 'question'">
        <div v-if="item.need.question_count !== null" class="workbench-review__content" data-testid="workbench-question">
          <p class="workbench-review__meta">
            <span class="workbench-review__blocking">{{ workbenchMessage('workbench.needs.blockingLabel') }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.projectName }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
          </p>
          <slot name="question" :item="item" :on-completed="() => emit('completed', item.key)" />
        </div>
        <div v-else class="workbench-review__content" data-testid="workbench-question-external">
          <h3 class="workbench-review__title">{{ item.title }}</h3>
          <p class="workbench-review__meta">
            <span class="workbench-review__blocking">{{ workbenchMessage('workbench.needs.blockingLabel') }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.projectName }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
          </p>
          <p class="workbench-review__prose">{{ workbenchMessage('workbench.needs.questionOpenHint') }}</p>
          <div class="workbench-review__actions">
            <BaseButton variant="primary" size="md" @click="emit('open', item.openTarget)">
              {{ workbenchMessage('workbench.needs.openConversationToHandle') }}
            </BaseButton>
          </div>
        </div>
      </template>

      <!-- 命令审批 -->
      <template v-else-if="item.need.kind === 'approval'">
        <div class="workbench-review__content" data-testid="workbench-approval">
          <p class="workbench-review__meta">
            <span class="workbench-review__blocking">{{ workbenchMessage('workbench.needs.blockingLabel') }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.projectName }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
          </p>
          <slot name="approval" :item="item" :on-completed="() => emit('completed', item.key)" />
        </div>
      </template>

      <!-- 待审核任务 -->
      <template v-else-if="item.need.kind === 'task' && item.need.cause === 'review'">
        <div class="workbench-review__content" data-testid="workbench-task-review">
          <h3 class="workbench-review__title">{{ item.title }}</h3>
          <p class="workbench-review__meta">
            <span>{{ item.projectName }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
          </p>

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
                  :project-name="item.projectName"
                  :document-id="doc.document_node_id"
                  :document-type="doc.document_type"
                  :title="stripDocumentExtension(doc.title)"
                  hide-meta
                  @open="openDeliverable(doc.document_node_id, doc.title)"
                >
                  <template #preview="slotProps">
                    <slot name="preview" v-bind="slotProps" />
                  </template>
                </OverviewOutputThumb>
                <div class="workbench-review__deliverable-bar">
                  <span
                    class="workbench-review__deliverable-name"
                    :title="stripDocumentExtension(doc.title)"
                  >
                    {{ stripDocumentExtension(doc.title) }}
                  </span>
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
          <p class="workbench-review__meta">
            <span>{{ item.projectName }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>{{ item.waitingText }}</span>
            <span class="workbench-sep" aria-hidden="true">·</span>
            <span>
              {{ item.need.cause === 'returned'
                ? workbenchMessage('workbench.needs.returned')
                : workbenchMessage('workbench.needs.unclaimed') }}
            </span>
          </p>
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
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import { BaseButton, CustomTextarea, IconButton } from '@linnya/renderer-ui';
import { ChevronIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { stripDocumentExtension, type OverviewNeedItem } from '../functions/overviewProjection';
import { approveWorkbenchTask, returnWorkbenchTask } from '../orchestration/submitTaskReview';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewOutputThumb from './OverviewOutputThumb.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const MAX_VISIBLE_DELIVERABLES = 3;

const props = defineProps<{
  readonly item: OverviewNeedItem;
  readonly index: number;
  readonly total: number;
  readonly handledElsewhere: boolean;
}>();

const emit = defineEmits<{
  prev: [];
  next: [];
  'next-available': [];
  close: [];
  completed: [key: string];
  open: [target: WorkbenchTarget];
}>();

defineSlots<{
  decision?: (props: { card: PendingDecision; onAnswered: () => void }) => unknown;
  question?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  approval?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  preview?: (props: {
    projectId: string;
    documentId: string;
    title: string;
    documentType: string;
  }) => unknown;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const returnTextarea = useTemplateRef<{ focus?: () => void }>('returnTextarea');

const submitting = ref(false);
const reviewError = ref<string | null>(null);

const returnDraft = computed(() => view.readTaskReturnDraft(props.item.key));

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

watch(() => props.item.key, () => {
  reviewError.value = null;
});

function updateReturnNote(note: string): void {
  view.writeTaskReturnDraft(props.item.key, {
    ...returnDraft.value,
    open: true,
    note,
  });
}

async function openReturn(): Promise<void> {
  reviewError.value = null;
  view.writeTaskReturnDraft(props.item.key, {
    ...returnDraft.value,
    open: true,
  });
  await nextTick();
  returnTextarea.value?.focus?.();
}

function cancelReturn(): void {
  if (submitting.value) return;
  reviewError.value = null;
  view.writeTaskReturnDraft(props.item.key, {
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
  const key = props.item.key;
  try {
    const result = await approveWorkbenchTask(key, props.item.projectId, props.item.need);
    if (result.outcome === 'ok') {
      emit('completed', key);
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
  const key = props.item.key;
  try {
    const result = await returnWorkbenchTask(
      key,
      props.item.projectId,
      props.item.need,
      returnDraft.value.note,
    );
    if (result.outcome === 'ok') {
      emit('completed', key);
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
