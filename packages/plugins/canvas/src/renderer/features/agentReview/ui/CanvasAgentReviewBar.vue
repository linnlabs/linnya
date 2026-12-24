<template>
  <!-- 收起时只占底部一行（与缩放条同高）：摘要、逐卡翻页、完成审阅；时间、改动列表、撤回与跳过说明在向上展开的面板里。 -->
  <div
    v-if="groups.length || withdrawal"
    class="canvas-agent-review"
    @pointerdown.stop
    @keydown.esc="expanded = false"
  >
    <section
      v-if="expanded"
      :id="panelId"
      class="canvas-agent-review-panel"
      :aria-label="t('canvas.review.panelLabel')"
    >
      <PopoverText
        v-if="error"
        kind="note"
        as="p"
        class="canvas-panel-error canvas-agent-review-error"
        role="alert"
      >
        {{ error }}
      </PopoverText>
      <div v-if="withdrawal" class="canvas-review-withdrawal" role="status">
        <span>
          {{
            t('canvas.review.withdrawalSummary', {
              mode: t(
                withdrawal.mode === 'redo'
                  ? 'canvas.review.mode.redo'
                  : 'canvas.review.mode.withdraw'
              ),
              applied: withdrawal.applied
                ? t('canvas.review.reversed', { count: withdrawal.applied })
                : t('canvas.review.reversedNone'),
              retained: withdrawal.retained,
              skipped: withdrawal.skipped,
            })
          }}
        </span>
        <BaseButton
          v-if="withdrawal.canRedo && groups.length"
          variant="plain"
          size="sm"
          :disabled="busy || readonly"
          @click="review.redoWithdrawal()"
        >
          {{ t('canvas.review.redoWithdrawal') }}
        </BaseButton>
        <details v-if="withdrawal.details.length" class="canvas-review-details">
          <summary>
            <ChevronIcon direction="right" class="canvas-review-details-arrow" aria-hidden="true" />
            {{ t('canvas.review.showReasons') }}
          </summary>
          <ul>
            <li v-for="(detail, row) in withdrawal.details" :key="row">
              {{ detail }}
            </li>
          </ul>
        </details>
      </div>
      <PopoverList v-if="groups.length > 1" class="canvas-agent-groups">
        <PopoverRow
          v-for="group in groups"
          :key="group.id"
          class="canvas-panel-row"
          :label="describeCanvasAgentGroupHeading(group)"
          :description="describeGroupState(group)"
          :selected="activeGroup?.id === group.id"
          :aria-current="activeGroup?.id === group.id ? 'true' : undefined"
          @click="activate(group)"
        />
      </PopoverList>
      <template v-if="activeGroup">
        <header v-if="groups.length === 1" class="canvas-agent-review-head">
          <span class="canvas-agent-title">{{ describeCanvasAgentGroupTitle(activeGroup) }}</span>
          <span class="canvas-agent-meta">
            {{ describeCanvasAgentGroupTime(activeGroup) }} ·
            {{ t(activeGroup.writing ? 'canvas.review.writing' : 'canvas.review.written') }}
          </span>
        </header>
        <PopoverList v-if="targets.length" as="ul" class="canvas-review-targets">
          <li v-for="target in targets" :key="target.id" class="canvas-review-target">
            <PopoverRow
              split
              class="canvas-panel-row"
              :selected="target.id === review.state.targetId.value"
              :aria-current="target.id === review.state.targetId.value ? 'true' : undefined"
              :title="`${target.description} · ${target.title}`"
              @activate="reveal(target)"
            >
              <template #label>
                <span class="canvas-review-target-kind">{{ kindLabels[target.kind] }}</span>
                {{ target.title }}
              </template>
              <template v-if="target.kind === 'deleted'" #trailing>
                <BaseButton
                  variant="plain"
                  tone="accent"
                  size="sm"
                  :disabled="busy || readonly"
                  @click="review.withdraw(target.groupId, [target.id])"
                >
                  {{ t('canvas.review.restore') }}
                </BaseButton>
              </template>
            </PopoverRow>
          </li>
        </PopoverList>
        <details
          v-if="activeGroup.outcomes.skippedWrites.length || !activeGroup.outcomes.complete"
          class="canvas-review-details"
        >
          <summary>
            <ChevronIcon direction="right" class="canvas-review-details-arrow" aria-hidden="true" />
            {{ t('canvas.review.skipped', { count: activeGroup.outcomes.skippedWrites.length })
            }}{{ activeGroup.outcomes.complete ? '' : t('canvas.review.incomplete') }}
          </summary>
          <ul>
            <li v-for="(text, row) in projectCanvasSkippedWrites(activeGroup, elements)" :key="row">
              {{ text }}
            </li>
          </ul>
        </details>
        <footer class="canvas-agent-review-foot">
          <BaseButton
            v-if="targets.length"
            variant="plain"
            size="sm"
            @click="
              emit(
                'locate',
                targets.filter(target => target.kind !== 'deleted').map(target => target.id)
              )
            "
          >
            {{ t('canvas.review.viewGroup') }}
          </BaseButton>
          <BaseButton
            v-if="!activeGroup.pendingApproval"
            variant="plain"
            size="sm"
            :disabled="busy || readonly"
            @click="review.withdraw(activeGroup.id)"
          >
            {{ t('canvas.review.withdrawGroup') }}
          </BaseButton>
        </footer>
      </template>
    </section>
    <!-- 外壳与缩放条同为 CommandBar；分组之间的分隔线由 ToolbarGroup 画：摘要｜逐卡翻页｜完成审阅。 -->
    <CommandBar class="canvas-agent-review-bar" :aria-label="t('canvas.review.barLabel')">
      <!-- 摘要所在的组可以收窄，窄画布里摘要文字省略，翻页和完成按钮保持完整。 -->
      <ToolbarGroup class="canvas-agent-review-lead">
        <button
          type="button"
          class="canvas-agent-review-summary"
          :class="{ 'is-warning': approval }"
          :aria-expanded="expanded"
          :aria-controls="expanded ? panelId : undefined"
          @click="expanded = !expanded"
        >
          <LinnyaLoadingIcon
            v-if="!approval && activeGroup?.writing"
            activity="generating"
            class="canvas-agent-status-icon"
          />
          <span
            v-else-if="!approval && activeGroup"
            class="canvas-agent-status"
            aria-hidden="true"
          />
          <span class="canvas-agent-summary-text">{{ summary }}</span>
          <ChevronIcon
            :direction="expanded ? 'down' : 'up'"
            class="canvas-agent-summary-arrow"
            aria-hidden="true"
          />
        </button>
        <template v-if="approval">
          <BaseButton
            variant="plain"
            size="sm"
            :disabled="busy || readonly"
            @click="review.approve(approval.id, 'deny')"
          >
            {{ t('canvas.review.deny') }}
          </BaseButton>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :disabled="busy || readonly"
            @click="review.approve(approval.id, 'allow')"
          >
            {{ t('canvas.review.allow') }}
          </BaseButton>
        </template>
        <BaseButton
          v-else-if="!activeGroup && withdrawal?.canRedo"
          variant="plain"
          size="sm"
          :disabled="busy || readonly"
          @click="review.redoWithdrawal()"
        >
          {{ t('canvas.review.redoWithdrawal') }}
        </BaseButton>
      </ToolbarGroup>
      <ToolbarGroup v-if="!approval && activeGroup && targets.length">
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.review.previous')"
          :disabled="busy"
          @click="navigate(-1)"
        >
          <ChevronIcon direction="left" />
        </ToolbarButton>
        <span class="canvas-review-position">{{ position }} / {{ targets.length }}</span>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.review.next')"
          :disabled="busy"
          @click="navigate(1)"
        >
          <ChevronIcon direction="right" />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup v-if="!approval && activeGroup">
        <BaseButton
          variant="plain"
          tone="accent"
          size="sm"
          :disabled="busy || readonly"
          @click="review.complete(activeGroup.id)"
        >
          {{ t('canvas.review.complete') }}
        </BaseButton>
      </ToolbarGroup>
    </CommandBar>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import {
  BaseButton,
  CommandBar,
  PopoverList,
  PopoverRow,
  PopoverText,
  ToolbarButton,
  ToolbarGroup,
} from '@linnya/renderer-ui';
import { ChevronIcon, LinnyaLoadingIcon } from '@linnya/renderer-ui/icons';
import {
  describeCanvasAgentApproval,
  describeCanvasAgentGroupCounts,
  describeCanvasAgentGroupHeading,
  describeCanvasAgentGroupSummary,
  describeCanvasAgentGroupTime,
  describeCanvasAgentGroupTitle,
} from '../functions/describeCanvasAgentGroup';
import type { CanvasAgentGroup, CanvasElement, CanvasElementId } from '@plugin/canvas/shared';
import type { CanvasReviewTarget } from '../definitions/agentReview';
import type { createCanvasAgentReview } from '../orchestration/createCanvasAgentReview';
import { canvasText as t } from '../../localization';
import { projectCanvasReviewTargets } from '../functions/projectCanvasReviewTargets';
import { projectCanvasSkippedWrites } from '../functions/projectCanvasReviewOutcome';
import { selectCanvasReviewTarget } from '../functions/selectCanvasReviewTarget';
const props = withDefaults(
  defineProps<{
    review: ReturnType<typeof createCanvasAgentReview>;
    readonly?: boolean;
    elements?: readonly CanvasElement[];
    documentTitles?: ReadonlyMap<string, string>;
  }>(),
  { elements: () => [], documentTitles: undefined }
);
const emit = defineEmits<{
  locate: [ids: readonly CanvasElementId[]];
  reveal: [target: CanvasReviewTarget];
}>();
const kindLabels = computed<Readonly<Record<CanvasReviewTarget['kind'], string>>>(() => ({
  added: t('canvas.review.kind.added'),
  updated: t('canvas.review.kind.updated'),
  deleted: t('canvas.review.kind.deleted'),
}));
const panelId = `canvas-agent-review-${useId()}`;
const expanded = ref(false);
const groups = computed(() => props.review.state.groups.value);
const activeGroup = computed(() =>
  groups.value.find(group => group.id === props.review.state.activeGroupId.value)
);
/** Agent 正停下等确认的批次必须在收起态直接可答，优先当前组。 */
// 待确认批次属于某一组；摘要要说清是谁请求的，所以连同所属组一起取。
const approvalGroup = computed(() =>
  activeGroup.value?.pendingApproval
    ? activeGroup.value
    : (groups.value.find(group => group.pendingApproval) ?? null)
);
const approval = computed(() => approvalGroup.value?.pendingApproval ?? null);
const targets = computed(() =>
  activeGroup.value
    ? projectCanvasReviewTargets(activeGroup.value, props.elements, props.documentTitles)
    : []
);
const position = computed(() =>
  Math.max(
    1,
    targets.value.findIndex(target => target.id === props.review.state.targetId.value) + 1
  )
);
const busy = computed(() => props.review.state.busy.value);
const error = computed(() => props.review.state.error.value);
const withdrawal = computed(() => props.review.withdrawal.value);
const summary = computed(() => {
  if (approvalGroup.value) {
    const pending = describeCanvasAgentApproval(approvalGroup.value);
    if (pending) return pending;
  }
  if (activeGroup.value)
    return (
      describeCanvasAgentGroupSummary(activeGroup.value) +
      (groups.value.length > 1
        ? t('canvas.review.groupsSuffix', { count: groups.value.length })
        : '')
    );
  const result = withdrawal.value;
  if (!result) return '';
  if (result.mode === 'redo') return t('canvas.review.redone');
  return result.applied
    ? t('canvas.review.withdrew', { count: result.applied })
    : t('canvas.review.withdrewNone');
});
// 审阅动作失败时展开面板给出原因；条目全部消失后下次出现仍从收起态开始。
watch(error, message => {
  if (message) expanded.value = true;
});
watch(
  () => groups.value.length > 0 || withdrawal.value !== null,
  visible => {
    if (!visible) expanded.value = false;
  }
);
function describeGroupState(group: CanvasAgentGroup): string {
  return t('canvas.review.groupState', {
    counts: describeCanvasAgentGroupCounts(group),
    state: t(group.writing ? 'canvas.review.writing' : 'canvas.review.written'),
  });
}
function activate(group: CanvasAgentGroup) {
  props.review.select(group.id);
  const target = projectCanvasReviewTargets(group, props.elements, props.documentTitles)[0];
  if (target) reveal(target);
}
function reveal(target: CanvasReviewTarget) {
  props.review.focus(target.id);
  emit('reveal', target);
  void props.review.review(target.id, target.groupId);
}
function navigate(direction: -1 | 1) {
  const target = selectCanvasReviewTarget(
    targets.value,
    props.review.state.targetId.value,
    direction
  );
  if (target) reveal(target);
}
</script>
