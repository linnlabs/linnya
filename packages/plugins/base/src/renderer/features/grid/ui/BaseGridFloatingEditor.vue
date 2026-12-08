<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  DROPDOWN_SURFACE_CLASSES,
  DropdownTransition,
  createPointAnchor,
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
import { BASE_GRID_HEADER_HEIGHT, type BaseGridTableSource } from '../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../functions/cellEditors';
import { resolveFloatingEditorAnchor } from '../functions/gridFloatingEditorAnchor';
import type { CreateLinkedRowRequestPayload } from '../functions/gridLinkedRow';
import BaseGridChoiceAndDateEditor from './editors/BaseGridChoiceAndDateEditor.vue';
import BaseGridStructuredEditor from './editors/BaseGridStructuredEditor.vue';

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
  locateCell: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<HTMLDivElement | null>(null);
const floatingEl = computed(() => panelRef.value);

const isChoiceOrDate = computed(
  () =>
    props.session.columnType === 'select' ||
    props.session.columnType === 'multi_select' ||
    props.session.columnType === 'status' ||
    props.session.columnType === 'date' ||
    props.session.columnType === 'datetime'
);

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

const { style: anchoredStyle, update: updateAnchorPosition } = useAnchoredPosition({
  anchor: computed(() => anchorState.value.anchor),
  floating: floatingEl,
  open: computed(() => true),
  placement: computed(() => ({
    side: anchorState.value.edge === 'bottom' ? ('top' as const) : ('bottom' as const),
    align: 'start' as const,
    gap: 4,
    padding: 8,
  })),
});

watch(
  () => [props.physicalScrollTop, props.scrollLeft, anchorState.value.offscreen] as const,
  () => {
    void updateAnchorPosition();
  }
);

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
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
  // 点击浮层本身或其内部门户子菜单（如 CustomSelect / TimePicker）时不关闭浮层。
  if (panelRef.value?.contains(target)) return;
  if (
    target instanceof Element &&
    target.closest(
      `.${DROPDOWN_SURFACE_CLASSES.root}, .linnya-dropdown-panel, .custom-select__options, .linnya-time-picker__panel`
    )
  ) {
    return;
  }
  // 拖动网格滚动条查看别处时，不强制打断浮层编辑（由滚出视口规则接管锚点）。
  if (props.viewportEl && target === props.viewportEl) return;
  if (props.session.conflict) return;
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
</script>

<template>
  <Teleport to="body">
    <DropdownTransition>
      <div
        ref="panelRef"
        :class="[
          DROPDOWN_SURFACE_CLASSES.root,
          DROPDOWN_SURFACE_CLASSES.panel,
          'base-grid__floating-editor',
        ]"
        :style="panelStyle"
        data-floating-editor="true"
        :data-editor-column-id="session.columnId"
        :data-offscreen-anchor="anchorState.offscreen ? 'true' : 'false'"
        :data-offscreen-edge="anchorState.edge ?? undefined"
        @mousedown.stop
      >
        <div class="base-grid__floating-editor-inner">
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
