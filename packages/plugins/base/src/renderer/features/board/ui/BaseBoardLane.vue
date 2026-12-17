<script setup lang="ts">
import { BaseStatusIcon } from '../../grid';
import { useAgentReviewMarker } from '../../agentReview';
import type { BaseWindowRow } from '@plugin/base/shared';
import { BOARD_CLASSES, BaseButton, CustomTextInput, IconButton, TagChip, useTimer } from '@linnya/renderer-ui';
import {
  AddIcon,
  ChevronIcon,
  MoreIcon,
  ProgressCircleIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  BaseGridCellSourceBadge,
  resolveColumnChoiceDisplay,
  resolveOptionColorTokens,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridCellEditorRegistry,
  type GridOptionColor,
  type GridTranslateFn,
} from '../../grid';
import { defaultBoardTranslate, formatBoardMessage } from '../definitions/boardMessages';
import type { BaseBoardDragState, BaseBoardLane, BaseBoardLaneMetrics } from '../definitions/boardTypes';
import {
  computeBoardLaneDynamicWindow,
  estimateBoardCardHeight,
} from '../functions/boardModel';
import { formatBoardCardTitle } from '../functions/boardCardContent';
import { useBoardCardHeights } from '../orchestration/useBoardCardHeights';
import { useBoardSlotGlide } from '../orchestration/useBoardSlotGlide';
import BaseBoardCardBody from './BaseBoardCardBody.vue';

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
    /** 视图设了排序时，卡片在列里的位置由排序决定，不显示落点线。 */
    manualOrder?: boolean;
    /** 刚放下一张卡片，卡位变化时滑过去。 */
    settling?: boolean;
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
    manualOrder: true,
    settling: false,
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

const trackRef = ref<HTMLDivElement | null>(null);
/** 刚跳转到的卡片：周围卡片量到实际高度后位置会变，再对准一次。 */
let revealIndex: number | null = null;
const revealTimer = useTimer();
const REVEAL_SETTLE_MS = 300;

const cardHeights = useBoardCardHeights({
  trackRef,
  rendered: () => renderedCards.value,
  layoutKey: () => props.cardColumns.map(column => column.id).join(','),
  beforeChange: () => {
    const anchor = cardWindow.value.visibleFirst;
    const topBefore = cardWindow.value.getSlotBounds(anchor).top;
    return () => {
      // 上方卡片的高度由估算变成实际值时，保持眼前的卡片不动。
      const shift = cardWindow.value.getSlotBounds(anchor).top - topBefore;
      void nextTick(() => {
        const el = viewportRef.value;
        if (!el) return;
        if (revealIndex !== null) revealCard(revealIndex);
        else if (shift !== 0 && el.scrollTop > 0) {
          el.scrollTop += shift;
          scrollTop.value = el.scrollTop;
        }
      });
    };
  },
});

/** 按位置存的高度，供虚拟列表定位；数据块被淘汰后沿用最后一次的值。 */
const indexHeights = new Map<number, number>();

const cardWindow = computed(() => {
  void props.revision;
  const sync = (idx: number): void => {
    const row = props.getCard(props.lane.keyId, idx);
    if (!row) return;
    const height = cardHeights.heightOf(row.rowId);
    if (height === undefined) indexHeights.delete(idx);
    else indexHeights.set(idx, height);
  };
  const compute = () =>
    computeBoardLaneDynamicWindow({
      totalCount: props.lane.count,
      defaultCardHeight: estimateBoardCardHeight(props.cardColumns.length),
      measuredHeights: indexHeights,
      viewportHeight: viewportHeight.value,
      scrollTop: scrollTop.value,
      overscan: 4,
    });

  for (const idx of Array.from(indexHeights.keys())) {
    if (idx >= props.lane.count) indexHeights.delete(idx);
    else sync(idx);
  }
  const win = compute();
  for (let idx = win.renderFirst; idx <= win.renderLast; idx += 1) sync(idx);
  return compute();
});

const renderedCards = computed(() => {
  void props.revision;
  return cardWindow.value.slots.map(slot => ({
    slot,
    row: props.getCard(props.lane.keyId, slot.index),
  }));
});

useBoardSlotGlide({ trackRef, cards: renderedCards, enabled: () => props.settling });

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

function cardTitle(row: BaseWindowRow | undefined): string {
  return formatBoardCardTitle({
    row,
    titleColumn: props.titleColumn,
    editorRegistry: props.editorRegistry,
    translate: props.translate,
  });
}

function cardDropSide(cardIndex: number): 'before' | 'after' | undefined {
  if (!props.manualOrder || !isDropTarget.value || props.drag?.dropCardIndex !== cardIndex) return undefined;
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
  revealIndex = cardIndex;
  revealTimer.start(() => {
    revealIndex = null;
  }, REVEAL_SETTLE_MS);
  revealCard(cardIndex);
}

function revealCard(cardIndex: number): void {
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
        [BOARD_CLASSES.dropTarget]: isDropTarget,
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
        <BaseStatusIcon
          v-if="lane.statusCategory"
          :kind="lane.statusCategory"
          :class="BOARD_CLASSES.laneIcon"
          :style="{ color: laneTokens.dot }"
          aria-hidden="true"
        />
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
      v-if="manualOrder && isDropTarget && drag?.dropCardIndex === null"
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
        ref="trackRef"
        :class="[BOARD_CLASSES.cards, 'base-board__lane-track']"
        :style="{ height: `${cardWindow.totalHeight}px` }"
      >
        <div
          v-for="item in renderedCards"
          :key="item.row?.rowId ?? item.slot.index"
          class="base-board__card-slot"
          :data-board-slot-row-id="item.row?.rowId"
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
                [BOARD_CLASSES.source]: drag?.active && item.row && drag.row.rowId === item.row.rowId,
                [BOARD_CLASSES.menuOpen]: Boolean(item.row && openMenuRowId === item.row.rowId),
              },
            ]"
            tabindex="0"
            :aria-label="cardTitle(item.row)"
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
            <BaseBoardCardBody
              :row="item.row"
              :table="table"
              :title-column="titleColumn"
              :card-columns="cardColumns"
              :editor-registry="editorRegistry"
              :translate="translate"
              @open-detail="item.row && emit('openDetail', item.row.rowId)"
            >
              <template v-if="item.row" #actions>
                <span
                  v-if="reviewMarker(item.row.rowId) !== undefined"
                  class="base-board__card-marker"
                >
                  <BaseGridCellSourceBadge
                    :written-at="reviewMarker(item.row.rowId)"
                    :translate="translate"
                    inline
                  />
                </span>
                <IconButton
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
              </template>
            </BaseBoardCardBody>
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
