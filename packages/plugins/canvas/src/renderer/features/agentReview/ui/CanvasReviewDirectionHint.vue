<template>
  <button
    type="button"
    class="canvas-review-direction"
    :class="hint.direction"
    :aria-label="
      t('canvas.review.marker.offscreen', {
        side: t(`canvas.side.${hint.direction}`),
        count: hint.targets.length,
      })
    "
    @click="revealFirst"
  >
    <ChevronIcon :direction="chevrons[hint.direction]" class="canvas-review-direction-icon" />
    {{ hint.targets.length }}
  </button>
</template>
<script setup lang="ts">
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { canvasText as t } from '../../localization';
import type { CanvasReviewDirection, CanvasReviewTarget } from '../definitions/agentReview';
import type { createCanvasAgentReview } from '../orchestration/createCanvasAgentReview';
const props = defineProps<{
  hint: CanvasReviewDirection;
  review: ReturnType<typeof createCanvasAgentReview>;
}>();
const emit = defineEmits<{ reveal: [target: CanvasReviewTarget] }>();
const chevrons = { left: 'left', right: 'right', top: 'up', bottom: 'down' } as const;
function revealFirst() {
  const target = props.hint.targets[0];
  if (!target) return;
  props.review.focus(target.id);
  emit('reveal', target);
  void props.review.review(target.id, target.groupId);
}
</script>
