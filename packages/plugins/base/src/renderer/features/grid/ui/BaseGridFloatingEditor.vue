<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { BaseButton, createPointAnchor, type AnchoredAnchor } from '@linnya/renderer-ui';
import { computed, ref, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { BASE_GRID_HEADER_HEIGHT, type BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../functions/cellEditors';
import { resolveFloatingEditorAnchor } from '../functions/gridFloatingEditorAnchor';
import type { CreateLinkedRowRequestPayload } from '../functions/gridLinkedRow';
import BaseGridEditorPopover from './BaseGridEditorPopover.vue';

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    viewportEl: HTMLDivElement | null;
    physicalScrollTop: number;
    scrollLeft: number;
    visibleFirstRow: number;
    visibleLastRow: number;
    canCreateOption?: boolean;
    creatingOption?: boolean;
    creatingLinkedRow?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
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
  locateCell: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const popoverRef = ref<InstanceType<typeof BaseGridEditorPopover> | null>(null);

const anchorState = computed<{
  readonly anchor: AnchoredAnchor | null;
  readonly offscreen: boolean;
  readonly edge: string | null;
}>(() => {
  // 显式依赖滚动与可见窗口变化，使单元格滚出或滚回视口时立即切换真实 DOM 锚点与视口边缘锚点。
  void props.physicalScrollTop;
  void props.scrollLeft;
  const viewport = props.viewportEl;
  if (!viewport) return { anchor: null, offscreen: false, edge: null };

  const escapeAttr = (value: string) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(value)
      : value.replace(/["\\]/g, '\\$&');
  const selector = `.base-grid__cell[data-row-id="${escapeAttr(props.session.rowId)}"][data-column-id="${escapeAttr(props.session.columnId)}"]`;
  const cellEl = viewport.querySelector<HTMLElement>(selector);
  const vpRect = viewport.getBoundingClientRect();
  const cellRect = cellEl ? cellEl.getBoundingClientRect() : null;
  const resolved = resolveFloatingEditorAnchor({
    cellRect,
    viewportRect: vpRect,
    headerHeight: BASE_GRID_HEADER_HEIGHT,
    cellRowIndex: props.session.rowIndex,
    visibleFirstRow: props.visibleFirstRow,
    visibleLastRow: props.visibleLastRow,
  });

  if (!resolved.offscreen && cellEl) {
    return { anchor: cellEl, offscreen: false, edge: null };
  }
  if (resolved.point) {
    return {
      anchor: createPointAnchor(resolved.point.x, resolved.point.y),
      offscreen: true,
      edge: resolved.edge,
    };
  }
  return { anchor: viewport, offscreen: true, edge: 'top' };
});

watch(
  () => [props.physicalScrollTop, props.scrollLeft, anchorState.value.offscreen] as const,
  () => {
    void popoverRef.value?.update();
  }
);

// 拖动网格滚动条查看别处时，不强制打断浮层编辑（由滚出视口规则接管锚点）。
function isViewportScrollbar(target: Node): boolean {
  return Boolean(props.viewportEl && target === props.viewportEl);
}
</script>


<template>
  <BaseGridEditorPopover
    ref="popoverRef"
    :session="session"
    :table="table"
    :anchor="anchorState.anchor"
    :side="anchorState.edge === 'bottom' ? 'top' : 'bottom'"
    :keep-open-on-pointer-down="isViewportScrollbar"
    :can-create-option="canCreateOption"
    :creating-option="creatingOption"
    :creating-linked-row="creatingLinkedRow"
    :translate="translate"
    :data-offscreen-anchor="anchorState.offscreen ? 'true' : 'false'"
    :data-offscreen-edge="anchorState.edge ?? undefined"
    @update:draft="emit('update:draft', $event)"
    @update:draft-value="emit('update:draftValue', $event)"
    @update:filter-query="emit('update:filterQuery', $event)"
    @commit="emit('commit', $event)"
    @commit-value="(val, reason) => emit('commitValue', val, reason)"
    @create-option="emit('createOption', $event)"
    @create-linked-row="emit('createLinkedRow', $event)"
    @cancel="emit('cancel')"
    @resolve-conflict-use-mine="emit('resolveConflictUseMine')"
    @resolve-conflict-use-latest="emit('resolveConflictUseLatest')"
    @open-conflict-record="emit('openConflictRecord')"
  >
    <template #notice>
      <div v-if="anchorState.offscreen" class="base-grid__offscreen-bar" role="status">
        <span class="base-grid__offscreen-text">
          {{ tGrid('base.grid.editor.offscreenNotice') }}
        </span>
        <BaseButton
          variant="ghost"
          size="sm"
          data-locate-edited-cell="true"
          @click="emit('locateCell')"
        >
          {{ tGrid('base.grid.editor.locateCell') }}
        </BaseButton>
      </div>
    </template>
  </BaseGridEditorPopover>
</template>
