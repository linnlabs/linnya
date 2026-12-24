<script setup lang="ts">
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import type { JsonValue } from '@app/schemas';
import {
  DROPDOWN_SURFACE_CLASSES,
  DropdownTransition,
  isModalOverlayOpen,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type AnchoredAnchor,
} from '@linnya/renderer-ui';
import { computed, ref, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../functions/cellEditors';
import type { CreateLinkedRowRequestPayload } from '../functions/gridLinkedRow';
import BaseGridConflictPanel from './BaseGridConflictPanel.vue';
import BaseGridOpenConflictButton from './BaseGridOpenConflictButton.vue';
import BaseGridChoiceAndDateEditor from './editors/BaseGridChoiceAndDateEditor.vue';
import BaseGridColorEditor from './editors/BaseGridColorEditor.vue';
import BaseGridStructuredEditor from './editors/BaseGridStructuredEditor.vue';

/**
 * 单选、多选、状态、日期、颜色与结构化列的浮层编辑器表面。网格格子与记录详情的字段共用这一份：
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
  openConflictRecord: [];
}>();

const panelRef = ref<HTMLDivElement | null>(null);

const isChoiceOrDate = computed(
  () =>
    props.session.columnType === 'select' ||
    props.session.columnType === 'multi_select' ||
    props.session.columnType === 'status' ||
    props.session.columnType === 'date' ||
    props.session.columnType === 'datetime'
);

const isContentEditor = computed(() =>
  ['color', 'date', 'datetime', 'recurrence'].includes(props.session.columnType)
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

useBasePopoverPress({
    type: 'pointerdown',
    active: () => !props.session.conflict,
    boundaries: () => [panelRef.value],
    // 模态层盖住整页时，按下属于模态层本身（点背景只关它），不算点到编辑浮层外面。
    keepOpen: target => Boolean(isModalOverlayOpen() || props.keepOpenOnPointerDown?.(target) ||
      (target instanceof Element && target.closest(`.${DROPDOWN_SURFACE_CLASSES.root}, .linnya-dropdown-panel, .custom-select__options, .linnya-time-picker__panel`))),
    onOutside: () => emit('commit', 'blur'),
});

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
        <div
          class="base-grid__floating-editor-inner"
          :class="{ 'base-grid__floating-editor-inner--content': isContentEditor }"
        >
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

          <BaseGridColorEditor
            v-else-if="session.columnType === 'color'"
            :session="session"
            :translate="translate"
            @update:draft-value="emit('update:draftValue', $event)"
            @commit-value="(val, reason) => emit('commitValue', val, reason)"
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
            <BaseGridOpenConflictButton
              v-if="session.uniqueConflict"
              :translate="translate"
              @open="emit('openConflictRecord')"
            />
          </p>

          <BaseGridConflictPanel
            v-if="session.conflict"
            :conflict="session.conflict"
            :submitting="session.submitting"
            variant="embedded"
            :translate="translate"
            @use-latest="emit('resolveConflictUseLatest')"
            @use-mine="emit('resolveConflictUseMine')"
          />
        </div>
      </div>
    </DropdownTransition>
  </Teleport>
</template>
