<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  DropdownPanel,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import {
  BaseGridChoiceAndDateEditor,
  BaseGridStructuredEditor,
  formatGridMessage,
  resolveGridText,
  type BaseGridTableSource,
  type CreateLinkedRowRequestPayload,
  type GridEditCommitReason,
  type GridEditSession,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../grid';
import { defaultRecordDetailTranslate } from '../definitions/recordDetailMessages';

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    anchorEl: HTMLElement;
    canCreateOption?: boolean;
    creatingOption?: boolean;
    creatingLinkedRow?: boolean;
    elevated?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    canCreateOption: false,
    creatingOption: false,
    creatingLinkedRow: false,
    elevated: false,
    translate: defaultRecordDetailTranslate,
  }
);

const emit = defineEmits<{
  'update:draft': [value: string];
  'update:draftValue': [value: JsonValue];
  'update:filterQuery': [value: string];
  commit: [reason: GridEditCommitReason];
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
  createOption: [name: string];
  createLinkedRow: [payload: CreateLinkedRowRequestPayload];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
}>();

function tGrid(key: GridMessageKey): string {
  return formatGridMessage(props.translate, key);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 6,
    padding: 12,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer(props.elevated ? 'portalMenu' : 'popover'),
}));

const isChoiceOrDate = computed(
  () =>
    props.session.columnType === 'select' ||
    props.session.columnType === 'multi_select' ||
    props.session.columnType === 'status' ||
    props.session.columnType === 'date' ||
    props.session.columnType === 'datetime'
);

const resolvedError = computed(() =>
  props.session.errorMessage ? resolveGridText(props.translate, props.session.errorMessage) : null
);

function onDocumentMouseDown(event: MouseEvent): void {
  if (props.session.conflict || props.session.submitting) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  emit('cancel');
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('cancel'),
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid__floating-editor"
      :style="panelStyle"
      data-detail-floating-editor="true"
      :data-editor-column-id="session.columnId"
    >
      <BaseGridChoiceAndDateEditor
        v-if="isChoiceOrDate"
        :session="session"
        :can-create-option="canCreateOption"
        :creating-option="creatingOption"
        :translate="translate"
        @update:draft="emit('update:draft', $event)"
        @update:draft-value="emit('update:draftValue', $event)"
        @update:filter-query="emit('update:filterQuery', $event)"
        @commit="emit('commit', $event)"
        @commit-value="(val, reason) => emit('commitValue', val, reason)"
        @create-option="emit('createOption', $event)"
        @cancel="emit('cancel')"
      />

      <BaseGridStructuredEditor
        v-else
        :session="session"
        :table="table"
        :creating-linked-row="creatingLinkedRow"
        :translate="translate"
        @update:draft-value="emit('update:draftValue', $event)"
        @update:filter-query="emit('update:filterQuery', $event)"
        @commit="emit('commit', $event)"
        @commit-value="(val, reason) => emit('commitValue', val, reason)"
        @create-linked-row="emit('createLinkedRow', $event)"
        @cancel="emit('cancel')"
      />

      <p v-if="resolvedError && !session.conflict" class="base-grid__popover-error" role="alert">
        {{ resolvedError }}
      </p>

      <div
        v-if="session.conflict"
        class="base-grid__popover-conflict"
        role="alert"
        data-conflict-panel="true"
      >
        <div class="base-grid__conflict-title">
          {{
            session.conflict.rowMissing
              ? tGrid('base.grid.conflict.titleMissing')
              : tGrid('base.grid.conflict.titleUpdated')
          }}
        </div>
        <div
          v-if="session.conflict.message"
          class="base-grid__conflict-message"
          data-conflict-message="true"
        >
          {{ session.conflict.message }}
        </div>
        <div v-if="!session.conflict.rowMissing" class="base-grid__conflict-row">
          <span class="base-grid__conflict-label">{{ tGrid('base.grid.conflict.latestLabel') }}</span>
          <span class="base-grid__conflict-value" data-conflict-latest="true">
            {{ session.conflict.latestDisplay || tGrid('base.grid.conflict.emptyValue') }}
          </span>
        </div>
        <div class="base-grid__conflict-actions">
          <BaseButton
            v-if="!session.conflict.rowMissing"
            variant="primary"
            size="sm"
            :disabled="session.submitting"
            data-conflict-action="use-mine"
            @click="emit('resolveConflictUseMine')"
          >
            {{ tGrid('base.grid.conflict.useMine') }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="session.submitting"
            data-conflict-action="use-latest"
            @click="emit('resolveConflictUseLatest')"
          >
            {{ tGrid('base.grid.conflict.useLatest') }}
          </BaseButton>
        </div>
      </div>
    </DropdownPanel>
  </Teleport>
</template>
