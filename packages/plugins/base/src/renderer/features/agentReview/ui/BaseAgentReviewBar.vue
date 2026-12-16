<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useHistoryTime, useLocalization } from '@app/localization';
import { BaseButton, CommandBar, ToolbarButton, ToolbarGroup } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { BaseAgentGroupSummary } from '../../../../shared/features/agentReview/messages';
import { baseText } from '../../localization/messages';
import type { ReviewMessageKey } from '../definitions/reviewMessages';
import type { useBaseAgentReview } from '../orchestration/useBaseAgentReview';

const props = defineProps<{
  review: ReturnType<typeof useBaseAgentReview>;
  columns: ReadonlyMap<string, string>;
}>();
const { t } = useLocalization();
const { historyDateTime } = useHistoryTime();
const text = (key: ReviewMessageKey, params?: Record<string, string | number>) =>
  t({ ...baseText(key), params });
const expanded = ref(false);
const panelId = useId();
const {
  groups,
  active,
  targets,
  index,
  focus,
  busy,
  error,
  lists,
  hiddenCount,
  ordering,
  pageCount,
  pageIndex,
  groupTargets,
} = props.review;
const position = computed(() => (targets.value.length ? Math.max(1, index.value + 1) : 0));
const totalTargets = computed(() => targets.value.length + hiddenCount.value);
// 一页最多 200 条记录，上一个、下一个只在本页内循环；分页时位置仍按本页数，另写整组总数。
const positionText = computed(() =>
  pageCount.value > 1
    ? text('base.review.pagedPosition', {
        position: position.value,
        loaded: totalTargets.value,
        total: groupTargets.value,
      })
    : `${position.value} / ${totalTargets.value}`
);
const sections = computed(() =>
  [
    { hidden: false, rows: lists.value.visible },
    { hidden: true, rows: lists.value.hidden },
  ].filter(section => section.rows.length)
);

function actor(group: BaseAgentGroupSummary) {
  if (!group.executor) return text('base.review.agent');
  return group.executor.name
    ? text('base.review.cliNamed', { name: group.executor.name })
    : text('base.review.cli');
}
function countLabel(unit: 'records' | 'cells', count: number) {
  return text(`base.review.${unit}.${count === 1 ? 'one' : 'many'}`, { count });
}
function describe(group: BaseAgentGroupSummary) {
  const { counts } = group;
  const parts: string[] = [];
  if (counts.updated)
    parts.push(
      text('base.review.modified', {
        records: countLabel('records', counts.updated),
        cells: countLabel('cells', counts.cells),
      })
    );
  if (counts.added)
    parts.push(text('base.review.added', { records: countLabel('records', counts.added) }));
  if (counts.deleted)
    parts.push(text('base.review.deleted', { records: countLabel('records', counts.deleted) }));
  return parts.join(' · ');
}
const summary = computed(() => {
  if (!active.value) return '';
  const summary = text('base.review.summary', {
    actor: actor(active.value),
    counts: describe(active.value),
  });
  return groups.value.length > 1
    ? text('base.review.groups', { summary, count: groups.value.length })
    : summary;
});
watch(error, value => {
  if (value) expanded.value = true;
});
watch(active, group => {
  if (!group) expanded.value = false;
});
watch(focus, target => {
  if (target) expanded.value = false;
});
</script>

<template>
  <div v-if="active" class="base-agent-review" @keydown.esc.stop="expanded = false">
    <section
      v-if="expanded"
      :id="panelId"
      class="base-agent-review__panel"
      :aria-label="text('base.review.panelLabel')"
    >
      <p v-if="error" class="base-agent-review__error" role="alert">
        {{ text(`base.review.${error}`) }}
      </p>
      <ul v-if="groups.length > 1" class="base-agent-review__groups">
        <li v-for="group in groups" :key="group.id">
          <button
            type="button"
            class="base-agent-review__entry"
            :aria-current="active.id === group.id ? 'true' : undefined"
            :disabled="busy"
            @click="review.select(group.id)"
          >
            <span>{{
              text('base.review.groupHeading', {
                actor: actor(group),
                time: historyDateTime(group.lastWriteAt),
              })
            }}</span>
            <small>{{ describe(group) }}</small>
          </button>
        </li>
      </ul>
      <p v-if="ordering" class="base-agent-review__visibility" role="status">
        {{ text('base.review.ordering') }}
      </p>
      <template v-else-if="error !== 'orderFailed'">
        <div
          v-for="section in sections"
          :key="String(section.hidden)"
          :class="{ 'base-agent-review__hidden': section.hidden }"
        >
          <h3 v-if="section.hidden" class="base-agent-review__visibility">
            {{ text('base.review.hidden') }}
          </h3>
          <ul class="base-agent-review__records">
            <li v-for="record in section.rows" :key="record.rowId">
              <template v-if="record.kind === 'updated'">
                <span class="base-agent-review__record-title">{{
                  record.title ?? text('base.review.untitled')
                }}</span>
                <div class="base-agent-review__fields">
                  <component
                    :is="section.hidden ? 'span' : 'button'"
                    v-for="cell in record.cells"
                    :key="cell.columnId"
                    class="base-agent-review__entry"
                    :type="section.hidden ? undefined : 'button'"
                    :aria-current="
                      !section.hidden &&
                      focus?.rowId === record.rowId &&
                      focus?.columnId === cell.columnId
                        ? 'true'
                        : undefined
                    "
                    :disabled="section.hidden ? undefined : busy"
                    @click="
                      !section.hidden &&
                      review.reveal({
                        rowId: record.rowId,
                        kind: record.kind,
                        columnId: cell.columnId,
                      })
                    "
                  >
                    {{ columns.get(cell.columnId) ?? cell.label ?? text('base.review.field') }}
                    <small v-if="cell.viewed">{{ text('base.review.viewed') }}</small>
                  </component>
                </div>
              </template>
              <component
                :is="section.hidden ? 'span' : 'button'"
                v-else
                class="base-agent-review__entry"
                :type="section.hidden ? undefined : 'button'"
                :aria-current="
                  !section.hidden && focus?.rowId === record.rowId ? 'true' : undefined
                "
                :disabled="section.hidden ? undefined : busy"
                @click="
                  !section.hidden && review.reveal({ rowId: record.rowId, kind: record.kind })
                "
              >
                <span
                  >{{ text(`base.review.kind.${record.kind}`) }} ·
                  {{ record.title ?? text('base.review.untitled') }}</span
                >
                <small v-if="record.viewed">{{ text('base.review.viewed') }}</small>
              </component>
            </li>
          </ul>
        </div>
      </template>
      <ToolbarGroup v-if="pageCount > 1">
        <ToolbarButton :label="text('base.review.previousPage')" :disabled="busy || pageIndex === 0"
          @click="review.changePage(-1)"><ChevronIcon direction="left" /></ToolbarButton>
        <span class="base-agent-review__position">{{ pageIndex + 1 }} / {{ pageCount }}</span>
        <ToolbarButton :label="text('base.review.nextPage')" :disabled="busy || pageIndex + 1 >= pageCount"
          @click="review.changePage(1)"><ChevronIcon direction="right" /></ToolbarButton>
      </ToolbarGroup>
    </section>
    <CommandBar class="base-agent-review__bar" :aria-label="text('base.review.barLabel')">
      <ToolbarGroup class="base-agent-review__lead">
        <button
          type="button"
          class="base-agent-review__summary"
          :title="summary"
          :aria-expanded="expanded"
          :aria-controls="expanded ? panelId : undefined"
          @click="expanded = !expanded"
        >
          <span class="base-agent-review__summary-text">{{ summary }}</span>
          <ChevronIcon :direction="expanded ? 'down' : 'up'" aria-hidden="true" />
        </button>
      </ToolbarGroup>
      <ToolbarGroup>
        <ToolbarButton
          :label="text('base.review.previous')"
          :disabled="busy || ordering || !targets.length"
          @click="review.navigate(-1)"
        >
          <ChevronIcon direction="left" />
        </ToolbarButton>
        <span class="base-agent-review__position" aria-live="polite"
          >{{ positionText }}</span
        >
        <ToolbarButton
          :label="text('base.review.next')"
          :disabled="busy || ordering || !targets.length"
          @click="review.navigate(1)"
        >
          <ChevronIcon direction="right" />
        </ToolbarButton>
      </ToolbarGroup>
      <span
        v-if="!ordering && hiddenCount && error !== 'orderFailed'"
        class="base-agent-review__visibility"
        role="status"
      >
        {{ text('base.review.hiddenCount', { count: hiddenCount }) }}
      </span>
      <ToolbarGroup>
        <BaseButton
          size="sm"
          variant="plain"
          tone="accent"
          :disabled="busy"
          @click="review.finish()"
        >
          {{ text('base.review.complete') }}
        </BaseButton>
      </ToolbarGroup>
    </CommandBar>
  </div>
</template>
