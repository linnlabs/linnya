<script setup lang="ts">
import { useAgentReviewMarker } from '../../agentReview';
import type { BaseWindowRow } from '@plugin/base/shared';
import { BOARD_CLASSES, BaseButton, CustomTextInput, IconButton, TagChip } from '@linnya/renderer-ui';
import {
  AddIcon,
  ChevronIcon,
  ClockIcon,
  MoreIcon,
  ProgressCircleIcon,
  SubtractCircleIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  BaseGridCellDisplay,
  BaseGridCellSourceBadge,
  resolveCellEditorRegistration,
  resolveColumnChoiceDisplay,
  resolveOptionColorTokens,
  resolveVisibleCardFields,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridOptionColor,
  type GridTranslateFn,
} from '../../grid';
import { defaultBoardTranslate, formatBoardMessage } from '../definitions/boardMessages';
import type { BaseBoardDragState, BaseBoardLane, BaseBoardLaneMetrics } from '../definitions/boardTypes';
import {
  computeBoardCardHeightForFields,
  computeBoardCardSlotPitch,
  computeBoardLaneDynamicWindow,
} from '../functions/boardModel';

const reviewMarker = useAgentReviewMarker();

const props = withDefaults(
  defineProps<{
    lane: BaseBoardLane;
    laneIndex: number;
    groupColumn?: BaseGridColumn | null;
    table: BaseGridTableSource;
    titleColumn: BaseGridColumn | null;
    cardColumns: readonly BaseGridColumn[];
    editorRegistry: GridCellEditorRegistry;
    revision: number;
    drag: BaseBoardDragState | null;
    openMenuRowId: string | null;
    activeFindCardIndex?: number | null;
    collapsed?: boolean;
    canAddCard?: boolean;
    addingCard?: boolean;
    getCard: (laneKeyId: string, cardIndex: number) => BaseWindowRow | undefined;
    translate?: GridTranslateFn;
  }>(),
  {
    groupColumn: null,
    activeFindCardIndex: null,
    collapsed: false,
    canAddCard: false,
    addingCard: false,
    translate: defaultBoardTranslate,
  }
);

const emit = defineEmits<{
  syncViewport: [
    laneKeyId: string,
    demand: {
      readonly visibleFirst: number;
      readonly visibleLast: number;
      readonly renderFirst: number;
      readonly renderLast: number;
    },
  ];
  cardPointerDown: [
    event: PointerEvent,
    row: BaseWindowRow,
    laneKeyId: string,
    cardIndex: number,
  ];
  cardClickCapture: [event: MouseEvent];
  openDetail: [rowId: string];
  openCardMenu: [event: MouseEvent, row: BaseWindowRow, laneKeyId: string];
  openCardContextMenu: [event: MouseEvent, row: BaseWindowRow, laneKeyId: string];
  navigateCard: [
    laneIndex: number,
    cardIndex: number,
    direction: 'up' | 'down' | 'left' | 'right',
  ];
  createCard: [lane: BaseBoardLane, title: string];
  toggleCollapse: [laneKeyId: string];
}>();

const composingCard = shallowRef(false);
const draftCardTitle = ref('');
const composerWrapRef = ref<HTMLDivElement | null>(null);

function startComposingCard(): void {
  if (!props.canAddCard || props.addingCard) return;
  composingCard.value = true;
  draftCardTitle.value = '';
  void nextTick(() => {
    composerWrapRef.value?.scrollIntoView?.({ block: 'nearest' });
    const input = composerWrapRef.value?.querySelector<HTMLInputElement>('input');
    input?.focus();
  });
}

function cancelComposingCard(): void {
  composingCard.value = false;
  draftCardTitle.value = '';
}

function submitComposingCard(): void {
  if (!composingCard.value || props.addingCard) return;
  const title = draftCardTitle.value.trim();
  composingCard.value = false;
  draftCardTitle.value = '';
  emit('createCard', props.lane, title);
}

function handleComposerKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    submitComposingCard();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelComposingCard();
  }
}

const viewportRef = ref<HTMLDivElement | null>(null);
const viewportHeight = shallowRef(560);
const scrollTop = shallowRef(0);
let resizeObserver: ResizeObserver | null = null;

const defaultCardHeight = computed(
  () => computeBoardCardSlotPitch(Math.min(props.cardColumns.length, 2)).cardHeight
);

const measuredHeights = new Map<number, number>();
let lastHeightCacheScope = '';

const cardWindow = computed(() => {
  void props.revision;
  const scopeKey = `${props.lane.keyId}|${props.cardColumns.map(c => c.id).join(',')}`;
  if (scopeKey !== lastHeightCacheScope) {
    measuredHeights.clear();
    lastHeightCacheScope = scopeKey;
  }

  // 清除越界条目并刷新仍在缓存中的行高度，避免字段值编辑后保留旧高度。
  for (const idx of Array.from(measuredHeights.keys())) {
    if (idx >= props.lane.count) {
      measuredHeights.delete(idx);
      continue;
    }
    const existingRow = props.getCard(props.lane.keyId, idx);
    if (existingRow) {
      const fields = resolveVisibleCardFields({
        row: existingRow,
        columns: props.cardColumns,
        editorRegistry: props.editorRegistry,
        translate: props.translate,
      });
      measuredHeights.set(
        idx,
        computeBoardCardHeightForFields(fields.visible.length, fields.omittedCount > 0)
      );
    }
  }

  const measureRange = (first: number, last: number): boolean => {
    let changed = false;
    for (let idx = first; idx <= last; idx += 1) {
      const row = props.getCard(props.lane.keyId, idx);
      if (!row) continue;
      const fields = resolveVisibleCardFields({
        row,
        columns: props.cardColumns,
        editorRegistry: props.editorRegistry,
        translate: props.translate,
      });
      const nextHeight = computeBoardCardHeightForFields(
        fields.visible.length,
        fields.omittedCount > 0
      );
      if (measuredHeights.get(idx) !== nextHeight) {
        measuredHeights.set(idx, nextHeight);
        changed = true;
      }
    }
    return changed;
  };

  let win = computeBoardLaneDynamicWindow({
    totalCount: props.lane.count,
    defaultCardHeight: defaultCardHeight.value,
    measuredHeights,
    viewportHeight: viewportHeight.value,
    scrollTop: scrollTop.value,
    overscan: 4,
  });

  if (win.slots.length > 0 && measureRange(win.renderFirst, win.renderLast)) {
    win = computeBoardLaneDynamicWindow({
      totalCount: props.lane.count,
      defaultCardHeight: defaultCardHeight.value,
      measuredHeights,
      viewportHeight: viewportHeight.value,
      scrollTop: scrollTop.value,
      overscan: 4,
    });
  }
  return win;
});

const renderedCards = computed(() => {
  void props.revision;
  return cardWindow.value.slots.map(slot => {
    const row = props.getCard(props.lane.keyId, slot.index);
    const fields = resolveVisibleCardFields({
      row,
      columns: props.cardColumns,
      editorRegistry: props.editorRegistry,
      translate: props.translate,
    });
    return { slot, row, fields };
  });
});

const laneTokens = computed(() =>
  resolveOptionColorTokens((props.lane.color as GridOptionColor | null) ?? undefined)
);

const laneChoiceDisplay = computed(() =>
  props.groupColumn ? resolveColumnChoiceDisplay(props.groupColumn) : 'symbol_text'
);

const isDropTarget = computed(
  () => Boolean(props.drag?.active && props.drag.dropLaneKeyId === props.lane.keyId)
);

function emitViewportDemand(): void {
  if (props.collapsed) return;
  emit('syncViewport', props.lane.keyId, {
    visibleFirst: cardWindow.value.visibleFirst,
    visibleLast: cardWindow.value.visibleLast,
    renderFirst: cardWindow.value.renderFirst,
    renderLast: cardWindow.value.renderLast,
  });
}

function onScroll(): void {
  const el = viewportRef.value;
  if (!el) return;
  scrollTop.value = el.scrollTop;
}

function formatCardTitle(row: BaseWindowRow | undefined): string {
  if (!row) return formatBoardMessage(props.translate, 'base.board.loadingCard');
  const col = props.titleColumn;
  if (!col) return row.rowId;
  const reg = resolveCellEditorRegistration(props.editorRegistry, col.type);
  const text = reg
    .formatDisplay(row.cells[col.id], {
      column: col,
      presentationText: row.presentation?.[col.id]?.text,
      translate: props.translate,
    })
    .trim();
  return text || formatBoardMessage(props.translate, 'base.board.emptyCardTitle');
}

function getRegistration(column: BaseGridColumn): GridCellEditorRegistration {
  return resolveCellEditorRegistration(props.editorRegistry, column.type);
}

function isRichDisplay(reg: GridCellEditorRegistration): boolean {
  const kind = reg.displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
}

function formatFieldPlain(row: BaseWindowRow, column: BaseGridColumn): string {
  const reg = getRegistration(column);
  return reg.formatDisplay(row.cells[column.id], {
    column,
    presentationText: row.presentation?.[column.id]?.text,
    translate: props.translate,
  });
}

function cardDropSide(cardIndex: number): 'before' | 'after' | undefined {
  if (!isDropTarget.value || props.drag?.dropCardIndex !== cardIndex) return undefined;
  return props.drag.dropPlacement;
}

function onCardKeydown(event: KeyboardEvent, row: BaseWindowRow | undefined, cardIndex: number): void {
  if (event.key === 'Enter' && row) {
    event.preventDefault();
    emit('openDetail', row.rowId);
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    emit('navigateCard', props.laneIndex, cardIndex, 'down');
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    emit('navigateCard', props.laneIndex, cardIndex, 'up');
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    emit('navigateCard', props.laneIndex, cardIndex, 'left');
    return;
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    emit('navigateCard', props.laneIndex, cardIndex, 'right');
  }
}

function scrollToCard(cardIndex: number): void {
  const el = viewportRef.value;
  if (!el || props.lane.count === 0) return;
  const clamped = Math.max(0, Math.min(props.lane.count - 1, cardIndex));
  const bounds = cardWindow.value.getSlotBounds(clamped);
  if (bounds.top < el.scrollTop) {
    el.scrollTop = bounds.top;
  } else if (bounds.top + bounds.cardHeight > el.scrollTop + viewportHeight.value) {
    el.scrollTop = Math.max(0, bounds.top + bounds.slotPitch - viewportHeight.value);
  }
  scrollTop.value = el.scrollTop;
  emitViewportDemand();
}

function scrollToFraction(fraction: number): void {
  const el = viewportRef.value;
  if (!el) return;
  const clamped = Math.max(0, Math.min(1, fraction));
  const maxTop = Math.max(0, cardWindow.value.totalHeight - viewportHeight.value);
  el.scrollTop = clamped * maxTop;
  scrollTop.value = el.scrollTop;
  emitViewportDemand();
}

function focusCardAt(cardIndex: number): boolean {
  const el = viewportRef.value;
  if (!el) return false;
  const target = el.querySelector<HTMLElement>(`[data-board-card-index="${cardIndex}"]`);
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

function getMetrics(): BaseBoardLaneMetrics {
  return {
    laneKeyId: props.lane.keyId,
    totalCards: props.lane.count,
    visibleFirst: cardWindow.value.visibleFirst,
    visibleLast: cardWindow.value.visibleLast,
    mountedCards: renderedCards.value.length,
  };
}

watch(
  () => [
    props.lane.keyId,
    props.lane.count,
    props.collapsed,
    cardWindow.value.renderFirst,
    cardWindow.value.renderLast,
  ],
  () => {
    emitViewportDemand();
  },
  { immediate: true }
);

onMounted(() => {
  const el = viewportRef.value;
  if (!el) return;
  viewportHeight.value = el.clientHeight > 0 ? el.clientHeight : 560;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height ?? el.clientHeight;
      if (h > 0 && h !== viewportHeight.value) {
        viewportHeight.value = h;
      }
    });
    resizeObserver.observe(el);
  }
  emitViewportDemand();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

defineExpose({ scrollToCard, scrollToFraction, focusCardAt, getMetrics });
</script>

<template>
  <section
    :class="[
      BOARD_CLASSES.lane,
      'base-board__lane-shell',
      {
        [BOARD_CLASSES.laneUnset]: lane.isEmpty,
        'base-board__lane-shell--collapsed': collapsed,
        'is-drop-target': isDropTarget,
      },
    ]"
    :data-board-lane-key="lane.keyId"
    :data-board-lane-collapsed="collapsed ? 'true' : undefined"
    :aria-label="lane.name"
  >
    <div
      v-if="collapsed"
      class="base-board__lane-collapsed-strip"
      data-board-lane-collapsed-strip="true"
      @click="emit('toggleCollapse', lane.keyId)"
    >
      <IconButton
        size="xs"
        variant="ghost"
        class="base-board__lane-collapse-btn"
        :label="formatBoardMessage(translate, 'base.board.expandLaneAria', { lane: lane.name })"
        data-board-lane-toggle-collapse="true"
        @click.stop="emit('toggleCollapse', lane.keyId)"
      >
        <ChevronIcon direction="right" />
      </IconButton>
      <span :class="BOARD_CLASSES.count" data-board-lane-count="true">{{ lane.count }}</span>
      <span class="base-board__lane-collapsed-title">{{ lane.name }}</span>
    </div>

    <template v-else>
    <p
      :class="BOARD_CLASSES.head"
      :data-board-lane-choice-display="!lane.isEmpty ? laneChoiceDisplay : undefined"
    >
      <template v-if="lane.isEmpty">
        <ProgressCircleIcon progress="empty" :class="BOARD_CLASSES.laneIcon" aria-hidden="true" />
        <span :class="BOARD_CLASSES.name">{{ lane.name }}</span>
      </template>
      <TagChip
        v-else-if="laneChoiceDisplay === 'tag'"
        :label="lane.name"
        :background-color="laneTokens.bg"
        text-color="var(--color-text-primary)"
      />
      <template v-else>
        <template v-if="lane.statusCategory">
          <ProgressCircleIcon
            v-if="lane.statusCategory === 'todo'"
            progress="empty"
            :class="BOARD_CLASSES.laneIcon"
            :style="{ color: laneTokens.dot }"
            aria-hidden="true"
          />
          <ProgressCircleIcon
            v-else-if="lane.statusCategory === 'doing'"
            progress="half"
            :class="BOARD_CLASSES.laneIcon"
            :style="{ color: laneTokens.dot }"
            aria-hidden="true"
          />
          <ClockIcon
            v-else-if="lane.statusCategory === 'review'"
            :class="BOARD_CLASSES.laneIcon"
            :style="{ color: laneTokens.dot }"
            aria-hidden="true"
          />
          <ProgressCircleIcon
            v-else-if="lane.statusCategory === 'done'"
            progress="complete"
            :class="BOARD_CLASSES.laneIcon"
            :style="{ color: laneTokens.dot }"
            aria-hidden="true"
          />
          <SubtractCircleIcon
            v-else
            :class="BOARD_CLASSES.laneIcon"
            :style="{ color: laneTokens.dot }"
            aria-hidden="true"
          />
        </template>
        <span
          v-else
          class="base-board__lane-dot"
          :style="{ backgroundColor: laneTokens.dot }"
          aria-hidden="true"
        />
        <span :class="BOARD_CLASSES.name">{{ lane.name }}</span>
      </template>
      <span :class="BOARD_CLASSES.count" data-board-lane-count="true">{{ lane.count }}</span>
      <IconButton
        size="xs"
        variant="ghost"
        class="base-board__lane-collapse-btn"
        :label="formatBoardMessage(translate, 'base.board.collapseLaneAria', { lane: lane.name })"
        data-board-lane-toggle-collapse="true"
        @click="emit('toggleCollapse', lane.keyId)"
      >
        <ChevronIcon direction="left" />
      </IconButton>
    </p>

    <div
      v-if="isDropTarget && drag?.dropCardIndex === null"
      :class="BOARD_CLASSES.dropLine"
      data-board-drop-line="true"
      aria-hidden="true"
    />

    <div ref="viewportRef" class="base-board__lane-viewport" @scroll="onScroll">
      <div v-if="lane.count === 0" class="base-board__lane-empty">
        {{ formatBoardMessage(translate, 'base.board.emptyLaneHint') }}
      </div>
      <div
        v-else
        :class="[BOARD_CLASSES.cards, 'base-board__lane-track']"
        :style="{ height: `${cardWindow.totalHeight}px` }"
      >
        <div
          v-for="item in renderedCards"
          :key="item.slot.index"
          class="base-board__card-slot"
          :data-drop-side="cardDropSide(item.slot.index)"
          :style="{
            height: `${item.slot.cardHeight}px`,
            transform: `translateY(${item.slot.top}px)`,
          }"
        >
          <article
            :class="[
              BOARD_CLASSES.card,
              'base-board__card-inner',
              {
                'is-source': drag?.active && item.row && drag.row.rowId === item.row.rowId,
                'is-menu-open': Boolean(item.row && openMenuRowId === item.row.rowId),
              },
            ]"
            tabindex="0"
            :aria-label="formatCardTitle(item.row)"
            :data-board-card-index="item.slot.index"
            :data-board-card-row-id="item.row?.rowId"
            :data-find-match="activeFindCardIndex === item.slot.index ? 'true' : undefined"
            @pointerdown="
              item.row && emit('cardPointerDown', $event, item.row, lane.keyId, item.slot.index)
            "
            @click.capture="emit('cardClickCapture', $event)"
            @click="item.row && emit('openDetail', item.row.rowId)"
            @contextmenu.prevent="
              item.row && emit('openCardContextMenu', $event, item.row, lane.keyId)
            "
            @keydown="onCardKeydown($event, item.row, item.slot.index)"
          >
            <div :class="[BOARD_CLASSES.cardHead, 'base-board__card-head']">
              <button
                type="button"
                tabindex="-1"
                :class="BOARD_CLASSES.title"
                @click.stop="item.row && emit('openDetail', item.row.rowId)"
              >
                {{ formatCardTitle(item.row) }}
              </button>
              <BaseGridCellSourceBadge
                v-if="item.row && reviewMarker(item.row.rowId) !== undefined"
                :written-at="reviewMarker(item.row.rowId)"
                :translate="translate"
                inline
              />
              <IconButton
                v-if="item.row"
                size="xs"
                variant="ghost"
                :class="BOARD_CLASSES.more"
                :active="openMenuRowId === item.row.rowId"
                :label="formatBoardMessage(translate, 'base.board.cardActionsAria')"
                aria-haspopup="menu"
                :aria-expanded="openMenuRowId === item.row.rowId"
                :data-board-card-menu="item.row.rowId"
                @pointerdown.stop
                @click.stop="emit('openCardMenu', $event, item.row, lane.keyId)"
              >
                <MoreIcon />
              </IconButton>
            </div>

            <div v-if="item.row && item.fields.visible.length > 0" class="base-board__card-fields">
              <div
                v-for="col in item.fields.visible"
                :key="col.id"
                class="base-board__card-field"
                :data-board-card-field="col.id"
              >
                <span class="base-board__card-field-label">{{ col.label }}</span>
                <span class="base-board__card-field-value">
                  <BaseGridCellDisplay
                    v-if="isRichDisplay(getRegistration(col))"
                    :column="col"
                    :registration="getRegistration(col)"
                    :value="item.row.cells[col.id]"
                    :presentation-text="item.row.presentation?.[col.id]?.text"
                    readonly
                    :resolve-asset-url="table.resolveAssetUrl"
                    :open-external-url="table.openExternalUrl"
                    :translate="translate"
                  />
                  <template v-else>{{ formatFieldPlain(item.row, col) }}</template>
                </span>
              </div>
              <div
                v-if="item.fields.omittedCount > 0"
                class="base-board__card-more"
                data-board-card-more="true"
              >
                {{ formatBoardMessage(translate, 'base.board.moreFields', { count: item.fields.omittedCount }) }}
              </div>
            </div>
          </article>
        </div>
      </div>

      <div v-if="canAddCard" class="base-board__lane-footer">
        <div
          v-if="composingCard"
          ref="composerWrapRef"
          class="base-board__lane-composer"
          data-board-lane-composer="true"
          :data-board-lane-composer-key="lane.keyId"
          @keydown="handleComposerKeydown"
        >
          <CustomTextInput
            control-class="base-table-text-control"
            :model-value="draftCardTitle"
            size="compact"
            :placeholder="formatBoardMessage(translate, 'base.board.addCardPlaceholder')"
            data-board-lane-composer-input="true"
            @update:model-value="draftCardTitle = String($event ?? '')"
          />
          <div class="base-board__lane-composer-actions">
            <BaseButton
              size="sm"
              variant="primary"
              :disabled="addingCard"
              data-board-lane-composer-submit="true"
              @click="submitComposingCard"
            >
              {{ formatBoardMessage(translate, 'base.board.addCardConfirm') }}
            </BaseButton>
            <BaseButton
              size="sm"
              variant="ghost"
              data-board-lane-composer-cancel="true"
              @click="cancelComposingCard"
            >
              {{ formatBoardMessage(translate, 'base.board.addCardCancel') }}
            </BaseButton>
          </div>
        </div>
        <BaseButton
          v-else
          size="sm"
          variant="ghost"
          class="base-board__lane-add-btn"
          :disabled="addingCard"
          :aria-label="formatBoardMessage(translate, 'base.board.addCardAria', { lane: lane.name })"
          data-board-lane-add="true"
          :data-board-lane-add-key="lane.keyId"
          @click="startComposingCard"
        >
          <AddIcon class="base-board__btn-icon" aria-hidden="true" />
          <span class="base-board__btn-text">{{ formatBoardMessage(translate, 'base.board.addCard') }}</span>
        </BaseButton>
      </div>
    </div>
    </template>
  </section>
</template>
