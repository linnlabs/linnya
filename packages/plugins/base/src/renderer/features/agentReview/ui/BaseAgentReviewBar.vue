<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useHistoryTime, useLocalization } from '@app/localization';
import { BaseButton, CommandBar, ToolbarButton, ToolbarGroup } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { BaseAgentGroup } from '../../../../shared/features/agentReview/messages';
import { baseText } from '../../localization/messages';
import type { ReviewMessageKey } from '../definitions/reviewMessages';
import { countAgentChanges } from '../functions/projectAgentReview';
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
const recordsList = ref<HTMLUListElement | null>(null);
const panelId = useId();
const { groups, active, targets, index, focus, busy, error } = props.review;
const position = computed(() => Math.max(1, index.value + 1));

function actor(group: BaseAgentGroup) {
  if (!group.executor) return text('base.review.agent');
  return group.executor.name
    ? text('base.review.cliNamed', { name: group.executor.name })
    : text('base.review.cli');
}
function countLabel(unit: 'records' | 'cells', count: number) {
  return text(`base.review.${unit}.${count === 1 ? 'one' : 'many'}`, { count });
}
function describe(group: BaseAgentGroup) {
  const counts = countAgentChanges(group);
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
watch(focus, async target => {
  if (!target) return;
  // 回收条目在清单中查看，其余条目让出网格，避免展开的面板遮住刚定位的格子。
  expanded.value = target.kind === 'deleted';
  if (expanded.value) {
    await nextTick();
    recordsList.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }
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
      <ul ref="recordsList" class="base-agent-review__records">
        <li v-for="record in active.records" :key="record.rowId">
          <template v-if="record.kind === 'updated'">
            <span class="base-agent-review__record-title">{{
              record.title ?? text('base.review.untitled')
            }}</span>
            <div class="base-agent-review__fields">
              <button
                v-for="cell in record.cells"
                :key="cell.columnId"
                type="button"
                class="base-agent-review__entry"
                :aria-current="
                  focus?.rowId === record.rowId && focus?.columnId === cell.columnId
                    ? 'true'
                    : undefined
                "
                :disabled="busy"
                @click="
                  review.reveal({ rowId: record.rowId, kind: record.kind, columnId: cell.columnId })
                "
              >
                {{ columns.get(cell.columnId) ?? cell.label ?? text('base.review.field') }}
                <small v-if="cell.viewed">{{ text('base.review.viewed') }}</small>
              </button>
            </div>
          </template>
          <button
            v-else
            type="button"
            class="base-agent-review__entry"
            :aria-current="focus?.rowId === record.rowId ? 'true' : undefined"
            :disabled="busy"
            @click="review.reveal({ rowId: record.rowId, kind: record.kind })"
          >
            <span
              >{{ text(`base.review.kind.${record.kind}`) }} ·
              {{ record.title ?? text('base.review.untitled') }}</span
            >
            <small v-if="record.viewed">{{ text('base.review.viewed') }}</small>
          </button>
        </li>
      </ul>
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
          :disabled="busy"
          @click="review.navigate(-1)"
        >
          <ChevronIcon direction="left" />
        </ToolbarButton>
        <span class="base-agent-review__position" aria-live="polite"
          >{{ position }} / {{ targets.length }}</span
        >
        <ToolbarButton
          :label="text('base.review.next')"
          :disabled="busy"
          @click="review.navigate(1)"
        >
          <ChevronIcon direction="right" />
        </ToolbarButton>
      </ToolbarGroup>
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
