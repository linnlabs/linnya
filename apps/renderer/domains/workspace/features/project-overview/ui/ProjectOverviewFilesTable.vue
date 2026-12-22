<!--
  文件页表格：表头吸顶，表体在页面的整页滚动区里按行虚拟渲染。
  文件名和“生成于”是链接，单击打开；点行内其他位置只选中这一行，双击或按 Enter 打开，↑↓ 在行间移动。
  选中状态归页面持有：切到看板再切回来时选区还在。
-->
<template>
  <div class="project-overview__table" role="table" :style="tableStyle">
    <div class="project-overview__header" role="row">
      <ProjectOverviewHeaderCell
        v-for="column in headerColumns"
        :key="column.id"
        :class="`project-overview__cell--${column.id}`"
        :label="workspaceMessage(projectOverviewColumnMessageKey(column.id))"
        :sort-direction="sort.key === column.id ? sort.direction : null"
        :actions="projectOverviewHeaderMenuActions(column.id)"
        @action="action => runHeaderAction(column.id, action)"
        @resize-start="event => startResize(event, column.id)"
        @resize-reset="resetColumnWidth(column.id)"
      />
    </div>

    <div v-if="status === 'loading'" class="project-overview__state">
      <SkeletonRows :label="workspaceMessage('workspace.projectOverview.loading')" :rows="8" icon />
    </div>
    <p v-else-if="status === 'error'" class="project-overview__state project-overview__state--text">
      {{ workspaceMessage('workspace.projectOverview.loadFailed') }}
    </p>
    <p v-else-if="totalCount === 0" class="project-overview__state project-overview__state--text">
      {{ workspaceMessage('workspace.projectOverview.empty') }}
    </p>
    <div v-else-if="rows.length === 0" class="project-overview__state project-overview__state--text">
      <span>{{ workspaceMessage('workspace.projectOverview.noMatch') }}</span>
      <BaseButton variant="plain" size="sm" class="project-overview__clear-all" @click="emit('clear-filters')">
        {{ workspaceMessage('workspace.projectOverview.clearFilter') }}
      </BaseButton>
    </div>

    <div
      v-else
      ref="bodyRef"
      class="project-overview__body"
      role="rowgroup"
      :style="{ height: `${virtualizer.getTotalSize()}px` }"
    >
      <div
        v-for="item in virtualizer.getVirtualItems()"
        :key="rows[item.index]?.documentId ?? item.index"
        class="project-overview__row"
        :data-document-id="rows[item.index]?.documentId"
        :class="{ 'is-selected': rows[item.index]?.documentId === selectedDocumentId }"
        role="row"
        tabindex="0"
        :aria-selected="rows[item.index]?.documentId === selectedDocumentId"
        :style="{ transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }"
        @click="selectRow(rows[item.index])"
        @focus="selectRow(rows[item.index])"
        @dblclick="openRow(rows[item.index])"
        @keydown.enter.self="openRow(rows[item.index])"
        @keydown.up.self.prevent="moveSelection(item.index, -1)"
        @keydown.down.self.prevent="moveSelection(item.index, 1)"
      >
        <template v-if="rows[item.index]">
          <div class="project-overview__cell project-overview__cell--name" role="cell">
            <component
              :is="presentation.documentType(rows[item.index]!.nodeType).iconComponent"
              class="project-overview__type-icon"
              :class="presentation.documentType(rows[item.index]!.nodeType).iconClass"
            />
            <LinkButton
              tabindex="-1"
              underline="hover"
              class="project-overview__name"
              @click.stop="openRow(rows[item.index])"
              @dblclick.stop
            >
              <MiddleTruncateText :text="rows[item.index]!.title" />
            </LinkButton>
          </div>
          <div
            v-for="column in visibleColumns"
            :key="column.id"
            class="project-overview__cell"
            :class="`project-overview__cell--${column.id}`"
            role="cell"
            :title="column.id === 'modified' ? rowText.modifiedWhenText(rows[item.index]!) : undefined"
          >
            <span
              v-if="column.id === 'tags'"
              class="project-overview__tags"
            >
              <TagChip
                v-for="tag in rows[item.index]!.tags"
                :key="tag.id"
                :label="tag.name"
              />
            </span>
            <template v-else-if="column.id === 'conversation'">
              <LinkButton
                v-if="rows[item.index]!.conversationId && rows[item.index]!.conversationTitle !== null"
                underline="hover"
                class="project-overview__conversation"
                :aria-label="`${workspaceMessage('workspace.projectOverview.openConversation')}：${rowText.conversationTitle(rows[item.index]!)}`"
                @click.stop="emit('open-conversation', rows[item.index]!.conversationId!)"
              >
                {{ rowText.conversationText(rows[item.index]!) }}
                <template #trailing>
                  <ChatIcon class="project-overview__conversation-icon" />
                </template>
              </LinkButton>
            </template>
            <template v-else-if="column.id === 'modified'">
              <span class="project-overview__modified-time">{{ rowText.timeText(rows[item.index]!.lastModifiedAt) }}</span>
              <span v-if="rowText.modifiedActorText(rows[item.index]!)" class="project-overview__actor">
                {{ rowText.modifiedActorText(rows[item.index]!) }}
              </span>
            </template>
            <span
              v-else-if="column.id === 'pending'"
              class="project-overview__pending"
            >{{ rowText.pendingText(rows[item.index]!) }}</span>
            <span v-else>
              {{ rowText.cellText(column.id, rows[item.index]!) }}
            </span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { BaseButton, LinkButton, MiddleTruncateText, SkeletonRows, TagChip } from '@linnya/renderer-ui';
import { ChatIcon } from '@linnya/renderer-ui/icons';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type {
  ProjectOverviewLoadStatus,
  ProjectOverviewPresentation,
  ProjectOverviewRow,
  ProjectOverviewSort,
  ProjectOverviewSortKey,
} from '../definitions/projectOverview';
import type { ProjectTableHeaderMenuAction } from '../definitions/projectOverviewToolbar';
import { projectOverviewColumnMessageKey } from '../functions/projectOverviewPresentation';
import { projectOverviewHeaderCommand, projectOverviewHeaderMenuActions } from '../functions/projectOverviewToolbar';
import { useProjectOverviewTableColumns } from '../orchestration/useProjectOverviewTableColumns';
import ProjectOverviewHeaderCell from './ProjectOverviewHeaderCell.vue';
import type { ProjectOverviewRowPresentation } from './useProjectOverviewRowPresentation';

const props = defineProps<{
  /** 筛选、排序之后的行。 */
  rows: readonly ProjectOverviewRow[];
  /** 筛选前的文档数：区分“项目里没有文件”和“没有匹配”。 */
  totalCount: number;
  status: ProjectOverviewLoadStatus;
  sort: ProjectOverviewSort;
  selectedDocumentId: string | null;
  presentation: ProjectOverviewPresentation;
  rowText: ProjectOverviewRowPresentation;
  /** 页面的整页滚动区：表头吸顶与虚拟渲染都以它为准。 */
  getScrollElement: () => HTMLElement | null;
}>();

const emit = defineEmits<{
  open: [row: ProjectOverviewRow];
  select: [row: ProjectOverviewRow];
  'open-conversation': [conversationId: string];
  'update:sort': [sort: ProjectOverviewSort];
  'clear-filters': [];
}>();

const ROW_HEIGHT = 36;

const { workspaceMessage } = useWorkspaceLocalization();
const { visibleColumns, headerColumns, tableStyle, startResize, resetColumnWidth, hideColumn } = useProjectOverviewTableColumns();

// 列头菜单：升序、降序，或隐藏这一列（名称列没有隐藏）。
function runHeaderAction(key: ProjectOverviewSortKey, action: ProjectTableHeaderMenuAction): void {
  const command = projectOverviewHeaderCommand(key, action);
  if (command?.kind === 'sort') emit('update:sort', command.sort);
  else if (command?.kind === 'hide') hideColumn(command.column);
}

// 表体在整页滚动区里按行虚拟渲染；表体上方还有表头，用它的偏移作 scrollMargin。
const bodyRef = ref<HTMLElement | null>(null);
const bodyOffset = ref(0);
const virtualizer = useVirtualizer(computed(() => ({
  count: props.rows.length,
  getScrollElement: props.getScrollElement,
  estimateSize: () => ROW_HEIGHT,
  overscan: 8,
  scrollMargin: bodyOffset.value,
  getItemKey: (index: number) => props.rows[index]?.documentId ?? index,
})));
watch(bodyRef, body => { bodyOffset.value = body?.offsetTop ?? 0; }, { flush: 'post' });

function selectRow(row: ProjectOverviewRow | undefined): void {
  if (row) emit('select', row);
}

function openRow(row: ProjectOverviewRow | undefined): void {
  if (row) emit('open', row);
}

function moveSelection(index: number, offset: -1 | 1): void {
  const target = props.rows[index + offset];
  if (!target) return;
  emit('select', target);
  virtualizer.value.scrollToIndex(index + offset);
  void nextTick(() => {
    const element = props.getScrollElement()?.querySelector<HTMLElement>(`[data-document-id="${CSS.escape(target.documentId)}"]`);
    element?.focus({ preventScroll: true });
  });
}
</script>
