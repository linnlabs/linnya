<template>
  <div class="workbench-timeline" :class="{ 'has-tail': tail }" data-testid="activity-timeline">
    <div ref="axisElement" class="workbench-timeline__axis" aria-hidden="true">
      <span v-for="tick in ticks" :key="tick.time" :style="{ left: `${tick.left}px` }">{{ tick.label }}</span>
    </div>
    <div class="workbench-timeline__grid" aria-hidden="true">
      <i v-for="tick in ticks" :key="tick.time" :style="{ left: `${tick.left}px` }" />
      <i v-if="day.today" class="workbench-timeline__now" />
    </div>
    <section v-for="group in groups" :key="group.id" class="workbench-timeline__project">
      <h2 :data-linnya-tooltip="group.name"><FolderIcon aria-hidden="true" /><span>{{ group.name }}</span></h2>
      <div v-for="{ row, name, bars, end, text } in group.lanes" :key="row.target.conversationId" class="workbench-lane">
        <button
          type="button"
          class="workbench-activity-link workbench-lane__title"
          :aria-label="name.label"
          :data-linnya-tooltip="row.title"
          :data-activity-conversation="row.target.conversationId"
          @click="emit('open', row.target)"
        >{{ row.title }}</button>
        <div class="workbench-lane__track">
          <span
            v-if="row.need"
            class="workbench-lane__waiting"
            aria-hidden="true"
            :style="{ left: `${end}px`, width: `${width - end}px` }"
          />
          <button
            v-for="{ bar, left, width: size, description } in bars"
            :key="bar.actualStart"
            class="workbench-activity-bar"
            type="button"
            :class="`is-${bar.status}`"
            :style="{ left: `${left}px`, width: `${size}px` }"
            :aria-label="description.label"
            :data-activity-status="bar.status"
            @mouseenter="preview($event, row, bar)"
            @mouseleave="leaveBar"
            @focus="preview($event, row, bar)"
            @blur="leaveBar"
            @click="openBar(row)"
          >
            <template v-if="outputs && bar.outputs.length">
              <DocumentTextIcon aria-hidden="true" />
              <span v-if="bar.outputs.length > 1">{{ bar.outputs.length }}</span>
            </template>
          </button>
          <div
            v-if="text"
            class="workbench-lane__step"
            :class="`is-${row.status}`"
            :style="{ left: `${row.status === 'interrupted' ? end : width}px` }"
            :data-linnya-tooltip="text"
          >
            <LinnyaLoadingIcon v-if="row.status === 'running'" />
            <button
              v-if="row.need"
              type="button"
              class="workbench-activity-link"
              :data-activity-need="row.need.key"
              @click="emit('need', row.need)"
            >{{ text }}</button>
            <span v-else>{{ text }}</span>
          </div>
        </div>
      </div>
    </section>
    <Teleport to="body">
      <DropdownPanel
        ref="detail"
        class="workbench-activity-detail"
        :show="!!hovered"
        :style="detailStyle"
        aria-hidden="true"
        data-testid="activity-detail"
      >
        <template v-if="hovered">
          <strong>{{ hovered.title }}</strong>
          <span>{{ hovered.when }}</span>
          <span v-for="doc in hovered.outputs" :key="doc.document_node_id" class="workbench-activity-detail__doc">
            <DocumentTextIcon />{{ stripDocumentExtension(doc.title) }}
          </span>
        </template>
      </DropdownPanel>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue';
import { useElementSize } from '@vueuse/core';
import { useHistoryTime } from '@app/localization';
import { DropdownPanel, rendererUiOverlayLayer, useAnchoredPosition, useEscapeLayer } from '@linnya/renderer-ui';
import { DocumentTextIcon, FolderIcon, LinnyaLoadingIcon } from '@linnya/renderer-ui/icons';
import type { ActivityDay, ActivityRow, ActivitySpan } from '../definitions/activity';
import type { OverviewNeedItem } from '../definitions/overviewProjection';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { activityGroups } from '../functions/activityProjection';
import { activityDescription, activityStateText } from '../functions/activityText';
import { activityAxis, activityTicks, positionActivityBars } from '../functions/activityTimeline';
import { stripDocumentExtension } from '../functions/overviewProjection';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ day: ActivityDay; now: number; outputs: boolean; step: boolean }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget]; need: [item: OverviewNeedItem] }>();
const { workbenchMessage: t } = useWorkbenchLocalization();
const { historyDateTime } = useHistoryTime();
const { width } = useElementSize(useTemplateRef('axisElement'));
const axis = computed(() => activityAxis(props.day, props.now, width.value));
const ticks = computed(() => activityTicks(axis.value, props.day.from));

function lane(row: ActivityRow) {
  const bars = positionActivityBars(axis.value, row, props.outputs).map(position => ({
    ...position, description: activityDescription(row, position.bar, props.outputs, t, historyDateTime),
  }));
  // 隐藏步骤时仍保留待办入口与中断文字，不能只凭斜纹和颜色区分状态。
  const text = props.step || row.status === 'interrupted' ? row.step : row.need ? activityStateText('waiting', t) : '';
  const name = activityDescription(row, row, props.outputs, t, historyDateTime);
  return { row, name, bars, end: bars[bars.length - 1]?.end ?? 0, text };
}
const groups = computed(() => activityGroups(props.day.rows).map(group => ({ ...group, lanes: group.rows.map(lane) })));

const tail = computed(() => groups.value.some(group => group.lanes.some(item => item.text)));

// 一个时间线只挂一个详情浮层。按对话与起点找最新一段，重读删除该段时一并收起。
const detail = useTemplateRef('detail');
const anchor = shallowRef<{ element: HTMLElement; id: string; start: number } | null>(null);
const hovered = computed(() => {
  const current = anchor.value;
  if (!current) return null;
  const row = props.day.rows.find(item => item.target.conversationId === current.id);
  const bar = row?.bars.find(item => item.actualStart === current.start);
  if (!row || !bar) return null;
  const { when } = activityDescription(row, bar, props.outputs, t, historyDateTime);
  return { title: row.title, when, outputs: props.outputs ? bar.outputs : [] };
});
const { style } = useAnchoredPosition({
  anchor: () => anchor.value?.element ?? null,
  floating: () => detail.value?.element ?? null,
  open: () => !!hovered.value,
  placement: { side: 'bottom', align: 'start', gap: 8 },
});
const detailStyle = computed(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('tooltip') }));
function preview(event: Event, row: ActivityRow, bar: ActivitySpan): void {
  const element = event.currentTarget;
  if (element instanceof HTMLElement) anchor.value = { element, id: row.target.conversationId, start: bar.actualStart };
}
/** 鼠标和键盘焦点可能在两条上，离开其中一条不能收掉另一条的详情。 */
function leaveBar(event: Event): void {
  if (anchor.value?.element === event.currentTarget) clearPreview();
}
function clearPreview(): void {
  anchor.value = null;
}
function openBar(row: ActivityRow): void {
  clearPreview();
  emit('open', row.target);
}
useEscapeLayer({ active: () => !!hovered.value, onEscape: clearPreview });
</script>
