<script setup lang="ts">
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import {
  BaseButton,
  DropdownPanel,
  Modal,
  PopoverFooter,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import type { BaseColumnTypeId, BaseTaskColumnType } from '@plugin/base/shared';
import {
  computed,
  nextTick,


  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import BaseGridNewColumnForm, {
  type BaseGridAddColumnRequest,
  type BaseGridCreateColumnSubmitPayload,
  type BaseGridNewColumnPlacement,
  type BaseGridNewColumnSubmitPayload,
} from './BaseGridNewColumnForm.vue';

export type {
  BaseGridAddColumnRequest,
  BaseGridCreateColumnSubmitPayload,
  BaseGridNewColumnPlacement,
  BaseGridNewColumnSubmitPayload,
};

const props = withDefaults(
  defineProps<{
    visible: boolean;
    anchorEl?: HTMLElement | null;
    placement?: BaseGridNewColumnPlacement | null;
    busy?: boolean;
    error?: string | null;
    similarName?: string | null;
    relationTables?: readonly { readonly id: string; readonly name: string }[];
    defaultTargetTableId?: string;
    initialType?: BaseColumnTypeId;
    /** 本表已有的任务列（种类 → 列名），类型菜单据此置灰。 */
    taskHolders?: ReadonlyMap<BaseTaskColumnType, string>;
    hasRecords?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    anchorEl: null,
    placement: null,
    busy: false,
    error: null,
    similarName: null,
    relationTables: () => [],
    defaultTargetTableId: '',
    initialType: 'text',
    taskHolders: () => new Map(),
    hasRecords: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:type': [type: BaseColumnTypeId];
  'update:taskType': [taskType: BaseTaskColumnType | null];
  submit: [payload: BaseGridNewColumnSubmitPayload];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const formRef = ref<InstanceType<typeof BaseGridNewColumnForm> | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl ?? null);
const isAnchoredVisible = computed(() => props.visible && anchorRef.value !== null);
const isModalVisible = computed(() => props.visible && anchorRef.value === null);

const retainedAnchorRef = shallowRef<HTMLElement | null>(null);
watch(
  anchorRef,
  next => {
    if (next) retainedAnchorRef.value = next;
  },
  { flush: 'sync', immediate: true }
);

const { style: anchoredStyle, update: updatePosition } = useAnchoredPosition({
  open: isAnchoredVisible,
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => {
    const anchor = anchorRef.value;
    const viewport = anchor?.closest('.base-grid__viewport');
    const align =
      anchor &&
      viewport &&
      viewport.getBoundingClientRect().right - anchor.getBoundingClientRect().left < 280
        ? ('end' as const)
        : ('start' as const);
    return {
      side: 'bottom' as const,
      align,
      gap: 8,
      viewportMargin: 8,
    };
  }),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

watch(anchorRef, () => {
  if (props.visible) {
    formRef.value?.resetState();
    void nextTick(() => {
      updatePosition();
      formRef.value?.focusName();
    });
  }
});

const canSubmit = computed(() => Boolean(formRef.value?.canSubmit));
const confirmSimilar = computed(() => Boolean(formRef.value?.confirmSimilar));
/** 一起建多列时的按钮文字（“创建 n 列”）；只建一列时为空，用原来的文字。 */
const submitLabel = computed(() => formRef.value?.submitLabel ?? null);

function closePopover(restoreFocus = false): void {
  const trigger = props.anchorEl ?? retainedAnchorRef.value;
  emit('close');
  if (restoreFocus && trigger?.isConnected) {
    const focusTarget = trigger.matches('button, [tabindex]')
      ? trigger
      : (trigger.querySelector<HTMLElement>('[data-col-action="menu"]') ?? trigger);
    void nextTick(() => focusTarget.focus({ preventScroll: true }));
  }
}

function handleSubmit(): void {
  formRef.value?.submit();
}

useBasePopoverPress({
    active: () => isAnchoredVisible.value,
    boundaries: () => [props.anchorEl, floatingEl.value],
    keepOpen: target => target instanceof Element && Boolean(target.closest('.custom-select__options, .linnya-dropdown-panel')),
    onOutside: () => closePopover(false),
});


useEscapeLayer({
  active: isAnchoredVisible,
  onEscape: event => {
    // 类型下拉开着时它在浮层栈顶，Esc 先关下拉，轮不到这里。
    event.preventDefault();
    event.stopPropagation();
    closePopover(true);
  },
});


</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isAnchoredVisible"
      inset="content"
      class="base-grid__new-col-popover"
      :style="panelStyle"
      role="dialog"
      :aria-label="tGrid('base.grid.column.createTitle')"
      data-new-column-popover="true"
      @contextmenu.prevent
    >
      <div class="base-grid__new-col-body">
        <BaseGridNewColumnForm
          v-if="isAnchoredVisible"
          ref="formRef"
          :visible="isAnchoredVisible"
          :placement="placement"
          :busy="busy"
          :error="error"
          :similar-name="similarName"
          :relation-tables="relationTables"
          :default-target-table-id="defaultTargetTableId"
          :initial-type="initialType"
          :task-holders="taskHolders"
          :has-records="hasRecords"
          :translate="translate"
          @update:type="emit('update:type', $event)"
          @update:task-type="emit('update:taskType', $event)"
          @submit="emit('submit', $event)"
          @layout-change="updatePosition"
        />

        <PopoverFooter align="end" data-new-col-actions="true">
          <BaseButton
            variant="plain"
            size="sm"
            :disabled="busy"
            data-create-col-cancel="true"
            @click="closePopover(true)"
          >
            {{ tGrid('base.grid.action.cancel') }}
          </BaseButton>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :disabled="!canSubmit"
            data-create-col-submit="true"
            @click="handleSubmit"
          >
            {{
              submitLabel ??
              tGrid(
                confirmSimilar
                  ? 'base.grid.column.createConfirmSimilar'
                  : 'base.grid.column.createConfirm'
              )
            }}
          </BaseButton>
        </PopoverFooter>
      </div>
    </DropdownPanel>
  </Teleport>

  <Modal
    v-if="isModalVisible"
    :is-visible="true"
    :title="tGrid('base.grid.column.createTitle')"
    width="420px"
    :close-on-esc="!busy"
    @close="closePopover(false)"
  >
    <div class="base-grid__dialog-body base-grid__new-col-body" data-column-dialog="create">
      <BaseGridNewColumnForm
        ref="formRef"
        :visible="isModalVisible"
        :placement="placement"
        :busy="busy"
        :error="error"
        :similar-name="similarName"
        :relation-tables="relationTables"
        :default-target-table-id="defaultTargetTableId"
        :initial-type="initialType"
        :task-holders="taskHolders"
        :has-records="hasRecords"
        :translate="translate"
        @update:type="emit('update:type', $event)"
        @update:task-type="emit('update:taskType', $event)"
        @submit="emit('submit', $event)"
      />
    </div>

    <template #footer>
      <div class="base-grid__dialog-footer" data-new-col-actions="true">
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="busy"
          data-create-col-cancel="true"
          @click="closePopover(false)"
        >
          {{ tGrid('base.grid.action.cancel') }}
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :disabled="!canSubmit"
          data-create-col-submit="true"
          @click="handleSubmit"
        >
          {{
            submitLabel ??
            tGrid(
              confirmSimilar
                ? 'base.grid.column.createConfirmSimilar'
                : 'base.grid.column.createConfirm'
            )
          }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>
