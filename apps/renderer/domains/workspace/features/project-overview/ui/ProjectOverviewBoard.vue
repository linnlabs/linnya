<!--
  看板：按一个单选字段分列，没填的一列放最后。把卡片拖到另一列就是把它的这个字段改成那一列的值；
  写入由页面完成（经语义层、记进行动账本）。看板外观用组件库的 BOARD_CLASSES，这里只补列头图标按阶段上色。
-->
<template>
  <div
    ref="boardRef"
    :class="[BOARD_CLASSES.root, {
      [BOARD_CLASSES.dragging]: drag?.active,
      [BOARD_CLASSES.canScrollLeft]: canScrollLeft,
      [BOARD_CLASSES.canScrollRight]: canScrollRight,
    }]"
    :style="{ [BOARD_LANES_PROPERTY]: lanes.length }"
  >
    <section
      v-for="(lane, laneIndex) in lanes"
      :key="lane.key ?? UNSET"
      :class="[BOARD_CLASSES.lane, {
        [BOARD_CLASSES.laneUnset]: lane.key === null,
        [BOARD_CLASSES.dropTarget]: isDropTarget(lane.key),
      }]"
      :data-lane-key="laneKey(lane.key)"
      :aria-label="lane.name"
    >
      <p :class="BOARD_CLASSES.head">
        <component
          :is="STAGE_ICONS[laneStage(lane, laneIndex)].icon"
          v-bind="STAGE_ICONS[laneStage(lane, laneIndex)].props"
          :class="[BOARD_CLASSES.laneIcon, `project-overview-board__stage-icon--${laneStage(lane, laneIndex)}`]"
        />
        <span :class="BOARD_CLASSES.name">{{ lane.name }}</span>
        <span :class="BOARD_CLASSES.count">{{ lane.rows.length }}</span>
      </p>
      <div v-if="isDropTarget(lane.key)" :class="BOARD_CLASSES.dropLine" aria-hidden="true" />
      <TransitionGroup :name="BOARD_CARD_TRANSITION" tag="div" :class="BOARD_CLASSES.cards">
        <article
          v-for="row in lane.rows"
          :key="row.documentId"
          :class="[BOARD_CLASSES.card, {
            [BOARD_CLASSES.source]: drag?.active && drag.row.documentId === row.documentId,
            [BOARD_CLASSES.menuOpen]: cardMenu?.row.documentId === row.documentId,
          }]"
          tabindex="0"
          :aria-label="row.title"
          @pointerdown="startDrag($event, row, lane.key)"
          @click.capture="swallowClickAfterDrag"
          @click="emit('peek', row)"
          @dblclick="emit('open', row)"
          @keydown.enter.self="emit('open', row)"
        >
          <div :class="BOARD_CLASSES.cardHead">
            <button type="button" tabindex="-1" :class="BOARD_CLASSES.title" @click.stop="emit('open', row)">
              <MiddleTruncateText :text="row.title" />
            </button>
            <IconButton
              v-if="!readonly"
              size="xs"
              variant="ghost"
              :class="BOARD_CLASSES.more"
              :active="cardMenu?.row.documentId === row.documentId"
              :label="workspaceMessage('workspace.projectOverview.board.cardActions')"
              aria-haspopup="menu"
              :aria-expanded="cardMenu?.row.documentId === row.documentId"
              @pointerdown.stop
              @click.stop="toggleCardMenu($event, row, lane.key)"
            >
              <MoreIcon />
            </IconButton>
          </div>
          <div v-if="row.tags.length > 0" :class="BOARD_CLASSES.tags">
            <TagChip v-for="tag in row.tags" :key="tag.id" :label="tag.name" />
          </div>
          <p v-if="fieldsText(row)" :class="BOARD_CLASSES.meta">{{ fieldsText(row) }}</p>
          <p :class="[BOARD_CLASSES.meta, BOARD_CLASSES.metaQuiet]">{{ whenText(row) }}</p>
        </article>
      </TransitionGroup>
    </section>

    <Teleport to="body">
      <article
        v-if="drag?.active"
        :class="[BOARD_CLASSES.card, BOARD_CLASSES.cardFloating]"
        :style="{ left: `${drag.x - drag.offsetX}px`, top: `${drag.y - drag.offsetY}px`, width: `${drag.width}px` }"
        aria-hidden="true"
      >
        <span :class="BOARD_CLASSES.title"><MiddleTruncateText :text="drag.row.title" /></span>
        <div v-if="drag.row.tags.length > 0" :class="BOARD_CLASSES.tags">
          <TagChip v-for="tag in drag.row.tags" :key="tag.id" :label="tag.name" />
        </div>
        <p v-if="fieldsText(drag.row)" :class="BOARD_CLASSES.meta">{{ fieldsText(drag.row) }}</p>
        <p :class="[BOARD_CLASSES.meta, BOARD_CLASSES.metaQuiet]">{{ whenText(drag.row) }}</p>
      </article>
    </Teleport>

    <Teleport to="body">
      <!-- 菜单表面挂载时自己播入场，外层只补共享退场；原点按实际落点取角。 -->
      <DropdownTransition leave-only>
        <div
          v-if="cardMenu !== null"
          ref="cardMenuRef"
          class="project-overview-filter__menu"
          :style="cardMenuStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="cardMenuOptions"
            :manual-mode="true"
            :parent-is-open="cardMenu !== null"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="cardMenuAnchor"
            :enable-keyboard-nav="true"
            options-max-height="320px"
            :class-names="{ options: 'project-overview-filter__options' }"
            @update:model-value="handleCardMenuSelect"
            @close="closeCardMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import type { ProjectOverviewField } from '@app/schemas';
import {
  BOARD_BODY_DRAGGING_CLASS,
  BOARD_CARD_TRANSITION,
  BOARD_CLASSES,
  BOARD_LANES_PROPERTY,
  CustomSelect,
  DropdownTransition,
  IconButton,
  TagChip,
  useAnchoredPosition,
  useFrameLoop,
  useTimer,
  type CustomSelectOption,
  MiddleTruncateText,
} from '@linnya/renderer-ui';
import { MoreIcon, ProgressCircleIcon, SubtractCircleIcon } from '@linnya/renderer-ui/icons';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectOverviewRow } from '../definitions/projectOverview';
import {
  boardCardFieldsText,
  resolveBoardLaneStage,
  type BoardLaneStage,
  type ProjectOverviewBoardLane,
} from '../functions/projectOverviewBoard';

const props = defineProps<{
  lanes: readonly ProjectOverviewBoardLane[];
  field: ProjectOverviewField;
  fields: readonly ProjectOverviewField[];
  readonly: boolean;
  whenText: (row: ProjectOverviewRow) => string;
}>();

const emit = defineEmits<{
  open: [row: ProjectOverviewRow];
  peek: [row: ProjectOverviewRow];
  move: [row: ProjectOverviewRow, optionId: string | null];
}>();

const { workspaceMessage } = useWorkspaceLocalization();

type ProgressState = InstanceType<typeof ProgressCircleIcon>['$props']['progress'];

// 未设置与未开始同为空圈，两者靠列头样式的颜色区分；已取消不在进度上，用圆形减号。
const STAGE_ICONS: Readonly<Record<BoardLaneStage, {
  readonly icon: Component;
  readonly props?: { readonly progress: ProgressState };
}>> = {
  unset: { icon: ProgressCircleIcon, props: { progress: 'empty' } },
  todo: { icon: ProgressCircleIcon, props: { progress: 'empty' } },
  'in-progress': { icon: ProgressCircleIcon, props: { progress: 'half' } },
  review: { icon: ProgressCircleIcon, props: { progress: 'review' } },
  done: { icon: ProgressCircleIcon, props: { progress: 'complete' } },
  canceled: { icon: SubtractCircleIcon },
};

const selectableLanesCount = computed(() => props.lanes.filter(lane => lane.key !== null).length);
function laneStage(lane: ProjectOverviewBoardLane, index: number): BoardLaneStage {
  return resolveBoardLaneStage(lane, index, selectableLanesCount.value);
}

const UNSET = '__unset__';
/** 指针移动超过这个距离才算拖动，否则是点击。 */
const DRAG_THRESHOLD_PX = 4;
const EDGE_AUTOSCROLL_ZONE_PX = 56;
const EDGE_AUTOSCROLL_MAX_STEP_PX = 14;
const laneKey = (key: string | null): string => key ?? UNSET;
const fieldsText = computed(() => (row: ProjectOverviewRow) => boardCardFieldsText(row, props.fields, props.field.id));

interface DragState {
  readonly row: ProjectOverviewRow;
  readonly sourceKey: string;
  readonly startX: number;
  readonly startY: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
  x: number;
  y: number;
  active: boolean;
  dropKey: string | null;
}

/*
 * 用指针事件自己做拖动，不用系统拖放：拖起的卡片是一张微微倾斜、阴影加深的纸跟着指针走，
 * 原卡片调淡留在原处，目标列出现落点占位。松手落在另一列才改值，Esc 取消。
 */
const boardRef = ref<HTMLElement | null>(null);
const drag = ref<DragState | null>(null);
let suppressClick = false;
const suppressClickReset = useTimer();

// 卡片快捷操作菜单：复用共享 Select + 锚点定位，支持一键移动到其他列、侧边预览或打开全屏编辑。
const cardMenu = ref<{ row: ProjectOverviewRow; currentKey: string; anchor: HTMLElement } | null>(null);
const cardMenuRef = ref<HTMLElement | null>(null);
const cardMenuAnchor = computed(() => cardMenu.value?.anchor ?? null);
const cardMenuOpen = computed(() => cardMenu.value !== null);
const { style: cardMenuStyle } = useAnchoredPosition({
  anchor: cardMenuAnchor,
  floating: cardMenuRef,
  open: cardMenuOpen,
  placement: { align: 'end' },
});

const cardMenuOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  const active = cardMenu.value;
  if (!active) return [];
  const moveOptions: CustomSelectOption<string>[] = props.lanes
    .filter(lane => laneKey(lane.key) !== active.currentKey)
    .map(lane => ({
      value: `move:${laneKey(lane.key)}`,
      text: workspaceMessage('workspace.projectOverview.board.moveTo', { lane: lane.name }),
    }));
  return [
    ...moveOptions,
    ...(moveOptions.length > 0 ? [{ isSeparator: true } as const] : []),
    { value: 'action:peek', text: workspaceMessage('workspace.projectOverview.board.peek') },
    { value: 'action:open', text: workspaceMessage('workspace.projectOverview.board.openFull') },
  ];
});

function toggleCardMenu(event: MouseEvent, row: ProjectOverviewRow, key: string | null): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  if (cardMenu.value?.row.documentId === row.documentId) {
    cardMenu.value = null;
    return;
  }
  cardMenu.value = { row, currentKey: laneKey(key), anchor: trigger };
}

function closeCardMenu(): void {
  cardMenu.value = null;
}

function handleCardMenuSelect(value: string | null): void {
  const active = cardMenu.value;
  cardMenu.value = null;
  if (!active || value === null) return;
  if (value === 'action:peek') {
    emit('peek', active.row);
    return;
  }
  if (value === 'action:open') {
    emit('open', active.row);
    return;
  }
  if (value.startsWith('move:')) {
    const target = value.slice('move:'.length);
    emit('move', active.row, target === UNSET ? null : target);
  }
}

// 水平滚动渐隐指示与拖动靠边自动滚屏。
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
let scrollHostElement: HTMLElement | null = null;
let scrollHostObserver: ResizeObserver | null = null;

function resolveBoardScrollHost(): HTMLElement | null {
  return boardRef.value?.closest<HTMLElement>('.os-viewport, .project-overview__scroll') ?? null;
}

function updateScrollFades(): void {
  const host = scrollHostElement ?? resolveBoardScrollHost();
  if (!host) {
    canScrollLeft.value = false;
    canScrollRight.value = false;
    return;
  }
  canScrollLeft.value = host.scrollLeft > 2;
  canScrollRight.value = host.scrollWidth - host.clientWidth - host.scrollLeft > 2;
}

const edgeScrollLoop = useFrameLoop(() => {
  const state = drag.value;
  const host = scrollHostElement ?? resolveBoardScrollHost();
  if (!state?.active || !host) return false;
  const rect = host.getBoundingClientRect();
  let delta = 0;
  if (state.x < rect.left + EDGE_AUTOSCROLL_ZONE_PX && host.scrollLeft > 0) {
    const ratio = Math.min(1, (rect.left + EDGE_AUTOSCROLL_ZONE_PX - state.x) / EDGE_AUTOSCROLL_ZONE_PX);
    delta = -Math.ceil(ratio * EDGE_AUTOSCROLL_MAX_STEP_PX);
  } else if (
    state.x > rect.right - EDGE_AUTOSCROLL_ZONE_PX
    && host.scrollLeft < host.scrollWidth - host.clientWidth
  ) {
    const ratio = Math.min(1, (state.x - (rect.right - EDGE_AUTOSCROLL_ZONE_PX)) / EDGE_AUTOSCROLL_ZONE_PX);
    delta = Math.ceil(ratio * EDGE_AUTOSCROLL_MAX_STEP_PX);
  }
  if (delta === 0) return false;
  host.scrollLeft += delta;
  state.dropKey = laneAt(state.x);
  updateScrollFades();
});

function stopEdgeAutoScroll(): void {
  edgeScrollLoop.stop();
}

function updateEdgeAutoScroll(): void {
  const state = drag.value;
  const host = scrollHostElement ?? resolveBoardScrollHost();
  if (!state?.active || !host) {
    stopEdgeAutoScroll();
    return;
  }
  const rect = host.getBoundingClientRect();
  const nearLeft = state.x < rect.left + EDGE_AUTOSCROLL_ZONE_PX && host.scrollLeft > 0;
  const nearRight = state.x > rect.right - EDGE_AUTOSCROLL_ZONE_PX && host.scrollLeft < host.scrollWidth - host.clientWidth;
  if (nearLeft || nearRight) {
    edgeScrollLoop.start();
  } else {
    stopEdgeAutoScroll();
  }
}

onMounted(async () => {
  await nextTick();
  scrollHostElement = resolveBoardScrollHost();
  scrollHostElement?.addEventListener('scroll', updateScrollFades, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    scrollHostObserver = new ResizeObserver(updateScrollFades);
    if (boardRef.value) scrollHostObserver.observe(boardRef.value);
    if (scrollHostElement) scrollHostObserver.observe(scrollHostElement);
  }
  updateScrollFades();
});

watch(() => props.lanes.length, () => {
  void nextTick(updateScrollFades);
});

function isDropTarget(key: string | null): boolean {
  const state = drag.value;
  return state !== null && state.active && state.dropKey === laneKey(key) && state.sourceKey !== laneKey(key);
}

function laneAt(x: number): string | null {
  const lanes = boardRef.value?.querySelectorAll<HTMLElement>(`.${BOARD_CLASSES.lane}`) ?? [];
  for (const lane of lanes) {
    const rect = lane.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right) return lane.dataset.laneKey ?? null;
  }
  return null;
}

function startDrag(event: PointerEvent, row: ProjectOverviewRow, key: string | null): void {
  if (props.readonly || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
  if (cardMenu.value !== null) cardMenu.value = null;
  const rect = event.currentTarget.getBoundingClientRect();
  drag.value = {
    row, sourceKey: laneKey(key), startX: event.clientX, startY: event.clientY,
    offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, width: rect.width,
    x: event.clientX, y: event.clientY, active: false, dropKey: null,
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', onKey, true);
}

function onMove(event: PointerEvent): void {
  const state = drag.value;
  if (!state) return;
  state.x = event.clientX;
  state.y = event.clientY;
  if (!state.active && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < DRAG_THRESHOLD_PX) return;
  if (!state.active) {
    state.active = true;
    document.body.classList.add(BOARD_BODY_DRAGGING_CLASS);
  }
  state.dropKey = laneAt(event.clientX);
  updateEdgeAutoScroll();
}

function onUp(): void {
  const state = drag.value;
  cleanup();
  if (!state?.active) return;
  suppressClick = true;
  if (state.dropKey !== null && state.dropKey !== state.sourceKey) {
    emit('move', state.row, state.dropKey === UNSET ? null : state.dropKey);
  }
}

function cancel(): void {
  if (drag.value?.active) suppressClick = true;
  cleanup();
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !drag.value?.active) return;
  event.preventDefault();
  event.stopPropagation();
  cancel();
}

/** 拖动结束时浏览器还会补一个 click，不能把它当成打开文档。 */
function swallowClickAfterDrag(event: MouseEvent): void {
  if (!suppressClick) return;
  suppressClick = false;
  event.preventDefault();
  event.stopPropagation();
}

function cleanup(): void {
  stopEdgeAutoScroll();
  drag.value = null;
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', cancel);
  window.removeEventListener('keydown', onKey, true);
  document.body.classList.remove(BOARD_BODY_DRAGGING_CLASS);
  // 没有补发 click（指针落在卡片外）时，下一轮清掉标记；浏览器在 pointerup 之后立刻补发的 click 排在它之前。
  suppressClickReset.start(() => { suppressClick = false; }, 0);
}

onBeforeUnmount(() => {
  cleanup();
  scrollHostElement?.removeEventListener('scroll', updateScrollFades);
  scrollHostObserver?.disconnect();
});
</script>
