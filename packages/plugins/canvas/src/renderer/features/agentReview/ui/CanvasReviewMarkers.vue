<template>
  <div class="canvas-review-markers" @pointerdown.stop>
    <div
      v-for="marker in markers"
      :key="keyOf(marker)"
      class="canvas-review-indicator"
      :class="marker.kind"
      @pointerenter="hovered = open(marker, $event)"
      @pointerleave="hovered = null"
      @focusin="focused = open(marker, $event)"
      @focusout="blur($event)"
      :style="{
        left: `${marker.x}px`,
        top: `${marker.y}px`,
        width: marker.width ? `${marker.width}px` : undefined,
        height: marker.height ? `${marker.height}px` : undefined,
      }"
    >
      <button
        type="button"
        class="canvas-review-indicator-dot"
        :aria-label="`${marker.description} · ${marker.title}`"
        @click="reveal(marker)"
      >
        <span v-if="marker.kind === 'deleted'">{{
          t('canvas.review.marker.deleted', { title: marker.title })
        }}</span>
      </button>
      <div
        v-if="active?.key === keyOf(marker)"
        :ref="bindPopover"
        class="canvas-review-popover"
        :style="style"
      >
        <p>{{ marker.description }} · {{ marker.title }}</p>
        <div class="canvas-review-popover-actions">
          <BaseButton
            variant="plain"
            size="sm"
            :disabled="busy || readonly"
            @click="review.withdraw(marker.groupId, [marker.id])"
          >
            {{
              t(
                marker.kind === 'deleted'
                  ? 'canvas.review.restore'
                  : 'canvas.review.marker.withdrawCard'
              )
            }}
          </BaseButton>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :disabled="busy"
            @click="review.review(marker.id, marker.groupId)"
          >
            {{ t('canvas.review.marker.viewed') }}
          </BaseButton>
        </div>
      </div>
    </div>
    <CanvasReviewDirectionHint
      v-for="hint in directions"
      :key="hint.direction"
      :hint="hint"
      :review="review"
      @reveal="emit('reveal', $event)"
    />
  </div>
</template>
<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { BaseButton, useAnchoredPosition } from '@linnya/renderer-ui';
import { canvasText as t } from '../../localization';
import type {
  CanvasReviewDirection,
  CanvasReviewMarker,
  CanvasReviewTarget,
} from '../definitions/agentReview';
import CanvasReviewDirectionHint from './CanvasReviewDirectionHint.vue';
import type { createCanvasAgentReview } from '../orchestration/createCanvasAgentReview';
const props = withDefaults(
  defineProps<{
    markers: readonly CanvasReviewMarker[];
    review: ReturnType<typeof createCanvasAgentReview>;
    readonly?: boolean;
    /** 浮在舞台边缘的离屏提示；底边的提示由页面放进底部控件栏，不经过这里，免得被底栏盖住。 */
    directions?: readonly CanvasReviewDirection[];
    /** 说明浮窗翻转与收边的边界：画布舞台。 */
    stage?: HTMLElement | null;
  }>(),
  { directions: () => [], stage: null }
);
const emit = defineEmits<{ reveal: [target: CanvasReviewTarget] }>();
const busy = computed(() => props.review.state.busy.value);
interface OpenMarker {
  readonly key: string;
  readonly anchor: Element;
}
const keyOf = (marker: CanvasReviewMarker) => `${marker.groupId}:${marker.id}`;
// 悬停或键盘焦点在哪个标记上，就为哪个标记打开说明；两者都有时以悬停为准，与原先 :hover / :focus-within 一致。
const hovered = shallowRef<OpenMarker | null>(null),
  focused = shallowRef<OpenMarker | null>(null),
  popover = ref<HTMLElement | null>(null);
const active = computed(() => {
  const value = hovered.value ?? focused.value;
  return value && props.markers.some(marker => keyOf(marker) === value.key) ? value : null;
});
/** 新增、修改的锚点是卡片右上角的小圆点；删除的锚点是整块虚线占位。 */
function open(marker: CanvasReviewMarker, event: Event): OpenMarker | null {
  const indicator = event.currentTarget;
  if (!(indicator instanceof HTMLElement)) return null;
  const dot = indicator.querySelector('.canvas-review-indicator-dot');
  return { key: keyOf(marker), anchor: marker.kind === 'deleted' || !dot ? indicator : dot };
}
// 写在 v-for 里的字符串 ref 会收成数组；同一时刻只开一个说明，用函数 ref 拿到那一个元素。
function bindPopover(element: unknown) {
  popover.value = element instanceof HTMLElement ? element : null;
}
function blur(event: FocusEvent) {
  const next = event.relatedTarget,
    indicator = event.currentTarget;
  if (!(next instanceof Node && indicator instanceof Node && indicator.contains(next)))
    focused.value = null;
}
/**
 * 说明默认开在卡片上沿之外、右端对齐圆点，不盖这张卡自己的正文；上方放不下（卡贴着舞台顶）才翻到下方。
 * 只为这一处浮窗定位，不避让别的卡：上方若有别的卡仍会被盖住，那是用户主动悬停时的临时说明。
 */
const { style, update } = useAnchoredPosition({
  anchor: () => active.value?.anchor,
  floating: popover,
  open: () => Boolean(active.value),
  placement: () => ({
    side: 'top',
    align: 'end',
    gap: 4,
    ...(props.stage ? { boundary: props.stage } : {}),
  }),
});
// 画布平移缩放只改标记的 left/top，不触发祖先滚动，开着的说明要跟着重算。
watch(
  () => props.markers,
  () => {
    if (active.value) void update();
  }
);
function reveal(target: CanvasReviewTarget) {
  props.review.focus(target.id);
  emit('reveal', target);
  void props.review.review(target.id, target.groupId);
}
</script>
