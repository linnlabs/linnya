<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  DROPDOWN_SURFACE_CLASSES,
  DropdownTransition,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type AnchoredAnchor,
} from '@linnya/renderer-ui';
import { computed, ref, watch, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../functions/cellEditors';
import type { CreateLinkedRowRequestPayload } from '../functions/gridLinkedRow';
import BaseGridChoiceAndDateEditor from './editors/BaseGridChoiceAndDateEditor.vue';
import BaseGridStructuredEditor from './editors/BaseGridStructuredEditor.vue';

/**
 * 单选、多选、状态、日期与结构化列的浮层编辑器表面。网格格子与记录详情的字段共用这一份：
 * 宽度、内边距、展开方向、点外部提交、Esc 只关本层都在这里，两处不各写一套。
 * 锚点由调用方给：网格按格子（滚出视口时换成视口边缘的点），详情按字段。
 * 调用方的 data-* 属性落在浮层表面上。
 */
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    anchor: AnchoredAnchor | null;
    side?: 'bottom' | 'top';
    layer?: 'popover' | 'portalMenu';
    /** 按下这些目标不算点外部（例如网格视口的滚动条、详情里正在编辑的字段本身）。 */
    keepOpenOnPointerDown?: (target: Node) => boolean;
    canCreateOption?: boolean;
    creatingOption?: boolean;
    creatingLinkedRow?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    side: 'bottom',
    layer: 'popover',
    keepOpenOnPointerDown: undefined,
    canCreateOption: false,
    creatingOption: false,
    creatingLinkedRow: false,
    translate: defaultGridMessageTranslate,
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

const panelRef = ref<HTMLDivElement | null>(null);

const isChoiceOrDate = computed(
  () =>
    props.session.columnType === 'select' ||
    props.session.columnType === 'multi_select' ||
    props.session.columnType === 'status' ||
    props.session.columnType === 'date' ||
    props.session.columnType === 'datetime'
);

// 定位、翻转与入场原点都由 useAnchoredPosition 写进样式变量，表面的展开方向跟着实际落点走，不写死向下。
const { style: anchoredStyle, update } = useAnchoredPosition({
  anchor: computed(() => props.anchor),
  floating: panelRef,
  open: computed(() => true),
  placement: computed(() => ({
    side: props.side,
    align: 'start' as const,
    gap: 4,
    padding: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer(props.layer),
}));

const resolvedError = computed(() =>
  props.session.errorMessage ? resolveGridText(props.translate, props.session.errorMessage) : null
);

useEscapeLayer({
  active: computed(() => true),
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    emit('cancel');
  },
});

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  // 点浮层本身或它传送出去的子面板（选择器选项、时间面板等）不算点外部。
  if (panelRef.value && containsWithControlledPopups(panelRef.value, target)) return;
  if (
    target instanceof Element &&
    target.closest(
      `.${DROPDOWN_SURFACE_CLASSES.root}, .linnya-dropdown-panel, .custom-select__options, .linnya-time-picker__panel`
    )
  ) {
    return;
  }
  if (props.keepOpenOnPointerDown?.(target)) return;
  // 冲突待处理时草稿不能自动提交，要用户在冲突面板里选。
  if (props.session.conflict) return;
  // 点外部提交草稿（与格内文字编辑失焦提交一致），不丢掉已选的值。
  emit('commit', 'blur');
}

watch(
  () => true,
  (_active, _prev, onCleanup) => {
    if (typeof document === 'undefined') return;
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    });
  },
  { immediate: true }
);

defineExpose({ update });
</script>

<template>
  <Teleport to="body">
    <DropdownTransition>
      <div
        ref="panelRef"
        v-bind="$attrs"
        :class="[
          DROPDOWN_SURFACE_CLASSES.root,
          DROPDOWN_SURFACE_CLASSES.panel,
          'base-grid__floating-editor',
        ]"
        :style="panelStyle"
        data-floating-editor="true"
        :data-editor-column-id="session.columnId"
        @mousedown.stop
      >
        <div class="base-grid__floating-editor-inner">
          <slot name="notice" />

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
              <span class="base-grid__conflict-label">
                {{ tGrid('base.grid.conflict.latestLabel') }}
              </span>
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
        </div>
      </div>
    </DropdownTransition>
  </Teleport>
</template>
