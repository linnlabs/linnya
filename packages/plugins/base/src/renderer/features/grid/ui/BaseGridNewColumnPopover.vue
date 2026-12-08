<script setup lang="ts">
import {
  BaseButton,
  DropdownPanel,
  Modal,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import type { BaseColumnTypeId } from '@plugin/base/shared';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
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
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:type': [type: BaseColumnTypeId];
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
const isTypePickerOpen = computed(() => Boolean(formRef.value?.typePickerOpen));

function closePopover(restoreFocus = false): void {
  const trigger = props.anchorEl ?? retainedAnchorRef.value;
  formRef.value?.closeTypePicker(false);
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

function onDocumentMouseDown(event: MouseEvent): void {
  if (!isAnchoredVisible.value) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl?.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  if (
    target instanceof Element &&
    target.closest('.custom-select__options, .linnya-dropdown-panel')
  ) {
    return;
  }
  closePopover(false);
}

useEscapeLayer({
  active: isAnchoredVisible,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    if (formRef.value?.closeTypePicker(true)) {
      return;
    }
    closePopover(true);
  },
});

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isAnchoredVisible"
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
          :translate="translate"
          @update:type="emit('update:type', $event)"
          @submit="emit('submit', $event)"
          @layout-change="updatePosition"
        />

        <div class="base-grid__new-col-actions" data-new-col-actions="true">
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
              tGrid(
                confirmSimilar
                  ? 'base.grid.column.createConfirmSimilar'
                  : 'base.grid.column.createConfirm'
              )
            }}
          </BaseButton>
        </div>
      </div>
    </DropdownPanel>
  </Teleport>

  <Modal
    v-if="isModalVisible"
    :is-visible="true"
    :title="tGrid('base.grid.column.createTitle')"
    width="420px"
    :close-on-esc="!busy && !isTypePickerOpen"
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
        :translate="translate"
        @update:type="emit('update:type', $event)"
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
