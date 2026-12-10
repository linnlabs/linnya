<script setup lang="ts">
import {
  AlertDialog,
  BaseButton,
  CustomCheckbox,
  CustomTextarea,
  DropdownPanel,
  anchoredMotionDirection,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties,
} from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import {
  defaultTaskTranslate,
  formatTaskMessage,
  type TaskMessageKey,
} from '../definitions/taskMessages';
import type { PendingTaskReclaim, PendingTaskReturn } from '../orchestration/useGridTasks';

const props = withDefaults(
  defineProps<{
    pendingReclaim: PendingTaskReclaim | null;
    pendingReturn: PendingTaskReturn | null;
    busy?: boolean;
    /** 详情面板就地展开退回输入，不需额外浮层；表格行与看板卡片菜单启用此浮层。 */
    showReturnPopover?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    busy: false,
    showReturnPopover: true,
    translate: defaultTaskTranslate,
  }
);

const emit = defineEmits<{
  confirmReclaim: [choice: { stopActiveRun: boolean }];
  'update:returnDraft': [value: string];
  submitReturn: [];
  cancel: [];
}>();

function tTask(
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatTaskMessage(props.translate, key, params);
}

// 默认不停：通知会在它这批工具做完后送到，它自己会停下写回；只有用户想立刻打断才勾选。
// 每次打开确认框都从不勾选开始，不沿用上一次的选择。
const stopActiveRun = ref(false);
watch(
  () => props.pendingReclaim,
  () => {
    stopActiveRun.value = false;
  }
);

// 放回待办与取消任务共用一个确认框，只换文案；取消任务时“取消”按钮改叫“返回”，免得两个“取消”并列。
const isCancelTask = computed(() => props.pendingReclaim?.action === 'cancel');
const reclaimTitle = computed(() => {
  const claimant = props.pendingReclaim?.state.claimantLabel;
  if (isCancelTask.value) {
    return claimant
      ? tTask('base.grid.task.cancelTaskTitleClaimed', { claimant })
      : tTask('base.grid.task.cancelTaskTitle');
  }
  return claimant
    ? tTask('base.grid.task.reclaimTitleClaimed', { claimant })
    : tTask('base.grid.task.reclaimTitle');
});

const returnPopoverOpen = computed(() => Boolean(props.showReturnPopover && props.pendingReturn));
const returnAnchorEl = computed(() => props.pendingReturn?.anchorEl ?? null);
const returnPanelCompRef = ref<ComponentPublicInstance | HTMLElement | null>(null);
const returnPanelEl = computed<HTMLElement | null>(() => {
  const raw = returnPanelCompRef.value;
  if (!raw) return null;
  if (raw instanceof HTMLElement) return raw;
  const el = raw.$el;
  return el instanceof HTMLElement ? el : null;
});

const { style: anchoredStyle, side: anchoredSide } = useAnchoredPosition({
  anchor: returnAnchorEl,
  floating: returnPanelEl,
  open: returnPopoverOpen,
  placement: computed(() => ({ side: 'bottom' as const, align: 'end' as const, gap: 8 })),
});

const returnDirection = computed(() => anchoredMotionDirection(anchoredSide.value));

const returnPanelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const canSubmitReturn = computed(
  () => !props.busy && Boolean(props.pendingReturn?.draft.trim())
);

function handleReturnKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canSubmitReturn.value) {
    event.preventDefault();
    emit('submitReturn');
  }
}

function onDocumentMouseDown(event: MouseEvent): void {
  if (!returnPopoverOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (returnPanelEl.value?.contains(target)) return;
  if (returnAnchorEl.value?.contains(target)) return;
  emit('cancel');
}

watch(
  returnPopoverOpen,
  open => {
    if (typeof document === 'undefined') return;
    if (open) {
      document.addEventListener('mousedown', onDocumentMouseDown, true);
      void nextTick(() => {
        const textarea = returnPanelEl.value?.querySelector<HTMLTextAreaElement>('textarea');
        textarea?.focus({ preventScroll: true });
      });
    } else {
      document.removeEventListener('mousedown', onDocumentMouseDown, true);
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('mousedown', onDocumentMouseDown, true);
  }
});

useEscapeLayer({
  active: returnPopoverOpen,
  onEscape: () => emit('cancel'),
});
</script>

<template>
  <AlertDialog
    v-if="pendingReclaim"
    :visible="true"
    :is-confirmation="true"
    :is-dangerous-action="true"
    default-action="cancel"
    :title="reclaimTitle"
    :message="tTask(isCancelTask ? 'base.grid.task.cancelTaskMessage' : 'base.grid.task.reclaimMessage')"
    :confirm-text="tTask(isCancelTask ? 'base.grid.task.cancelTaskConfirm' : 'base.grid.task.reclaimConfirm')"
    :cancel-text="tTask(isCancelTask ? 'base.grid.task.back' : 'base.grid.task.cancel')"
    @confirm="emit('confirmReclaim', { stopActiveRun })"
    @cancel="emit('cancel')"
    @close="emit('cancel')"
  >
    <CustomCheckbox
      v-if="pendingReclaim.state.claimantLabel"
      v-model="stopActiveRun"
      data-task-stop-run="true"
    >
      {{ tTask('base.grid.task.stopActiveRun') }}
    </CustomCheckbox>
  </AlertDialog>

  <Teleport to="body">
    <DropdownPanel
      v-if="returnPopoverOpen && pendingReturn"
      ref="returnPanelCompRef"
      :show="true"
      :direction="returnDirection"
      class="base-grid-task__return-popover"
      :style="returnPanelStyle"
      data-task-return-popover="true"
      @mousedown.stop
    >
      <div class="base-grid-task__return-header">
        <span class="base-grid-task__return-title">
          {{ tTask('base.grid.task.returnNoteLabel') }}
        </span>
      </div>
      <CustomTextarea
        control-class="base-table-text-control"
        size="compact"
        :rows="2"
        :auto-grow="true"
        :model-value="pendingReturn.draft"
        :placeholder="tTask('base.grid.task.returnNotePlaceholder')"
        :disabled="busy"
        data-task-return-input="true"
        @update:model-value="emit('update:returnDraft', $event)"
        @keydown="handleReturnKeydown"
      />
      <p class="base-grid-task__return-hint">
        {{ tTask('base.grid.task.returnNoteHint') }}
      </p>
      <p
        v-if="pendingReturn.error"
        class="base-grid-task__return-error"
        role="alert"
        data-task-return-error="true"
      >
        {{ pendingReturn.error }}
      </p>
      <div class="base-grid-task__return-actions">
        <BaseButton
          size="sm"
          variant="ghost"
          :disabled="busy"
          data-task-return-cancel="true"
          @click="emit('cancel')"
        >
          {{ tTask('base.grid.task.cancel') }}
        </BaseButton>
        <BaseButton
          size="sm"
          variant="primary"
          :disabled="!canSubmitReturn"
          data-task-return-submit="true"
          @click="emit('submitReturn')"
        >
          {{ tTask('base.grid.task.returnConfirm') }}
        </BaseButton>
      </div>
    </DropdownPanel>
  </Teleport>
</template>
