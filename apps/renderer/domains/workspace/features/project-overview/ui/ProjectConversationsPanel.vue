<!--
  项目概览的“对话”页：工具条、对话表和右侧详情。
  列表数据由视图持有（页签上要显示数量）；对话的写操作（置顶、改名、删除、打开）交给页面装配层，
  这里只清理过程文件（走存储空间接口）。
-->
<template>
  <div class="project-conversations">
    <!--
      左栏 = 工具条 + 对话表，右栏 = 详情栏。工具条只管对话表，所以放在左栏里：左栏右沿、工具条右沿、
      表头底线和选中行右端是同一条竖线；详情栏和它的分隔线从工具条顶部开始，一直到底。
    -->
    <div class="project-conversations__split">
      <div class="project-conversations__main">
        <div class="project-overview__toolbar-row">
          <CommandBar
            class="project-overview-toolbar"
            :aria-label="message('workspace.projectOverview.conversations.toolbar.label')"
          >
            <ToolbarGroup>
              <CustomTextInput
                v-model="query"
                type="search"
                size="compact"
                clearable
                class="project-overview-toolbar__search"
                control-class="project-overview__search-input"
                :placeholder="message('workspace.projectOverview.conversations.searchPlaceholder')"
                :aria-label="message('workspace.projectOverview.conversations.searchPlaceholder')"
              >
                <template #icon><SearchIcon /></template>
              </CustomTextInput>
            </ToolbarGroup>
            <ToolbarGroup class="project-overview-toolbar__rest">
              <ToolbarMenuButton
                :label="filterCount > 0
                  ? message('workspace.projectOverview.toolbar.filterCount', { count: filterCount })
                  : message('workspace.projectOverview.toolbar.filter')"
                :active="filterCount > 0"
                :arrow="false"
              >
                <FilterIcon />
                <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">
                  {{ message('workspace.projectOverview.toolbar.filter') }}
                </span>
                <span v-if="filterCount > 0" class="project-overview-toolbar__count">{{ filterCount }}</span>
                <template #panel>
                  <ProjectOverviewFilterPanel
                    :rows="filterRows"
                    :labels="filterPanelLabels"
                    @change="setFilterField"
                    @clear="clearFilterField"
                    @clear-all="clearFilterConditions"
                  />
                </template>
              </ToolbarMenuButton>
              <ToolbarMenuButton
                :label="sortButtonLabel"
                :active="!sortIsDefault"
                :options="sortOptions"
                :model-value="sort.key"
                :show-selected-checkmark="true"
                :arrow="false"
                @select="chooseSort"
              >
                <ArrowSortIcon :direction="sortIsDefault ? 'both' : sort.direction === 'asc' ? 'up' : 'down'" />
                <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">
                  {{ sortIsDefault
                    ? message('workspace.projectOverview.toolbar.sort')
                    : message('workspace.projectOverview.toolbar.sortBy', { column: message(columnMessageKey(sort.key)) }) }}
                </span>
              </ToolbarMenuButton>
              <div class="project-overview-toolbar__right">
                <span v-if="isFiltering && status === 'ready'" class="project-overview-toolbar__result" aria-live="polite">
                  {{ message('workspace.projectOverview.conversations.resultCount', { count: sortedRows.length }) }}
                </span>
              </div>
            </ToolbarGroup>
          </CommandBar>
        </div>
        <p v-if="searchFailed" class="project-overview__hint" role="status">
          {{ message('workspace.projectOverview.conversations.searchFailed') }}
        </p>
        <p v-if="searchTruncated" class="project-overview__hint">
          {{ message('workspace.projectOverview.conversations.searchTruncated', { count: PROJECT_CONVERSATIONS_SEARCH_LIMIT }) }}
        </p>

        <div
          ref="scrollHostRef"
          class="project-overview__scroll-host"
          data-overlay-scroll-theme="linnya"
        >
          <div ref="scrollMountRef" class="project-overview__scroll" data-overlayscrollbars-initialize>
            <div class="project-overview__table project-conversations__table" role="table" :style="tableStyle">
              <div class="project-overview__header" role="row">
                <!-- 对话表的列顺序固定、不能隐藏，列头菜单只有升序 · 降序。 -->
                <ProjectOverviewHeaderCell
                  v-for="column in PROJECT_CONVERSATION_COLUMN_IDS"
                  :key="column"
                  :label="message(columnMessageKey(column))"
                  :sort-direction="sort.key === column ? sort.direction : null"
                  :actions="HEADER_ACTIONS"
                  @action="action => runHeaderAction(column, action)"
                  @resize-start="event => columnResize.start(event, column)"
                  @resize-reset="layoutStore.resetColumn(column)"
                />
              </div>

              <div v-if="status === 'loading' || (queryLoading && !queryResult)" class="project-overview__state">
                <SkeletonRows :label="message('workspace.projectOverview.loading')" :rows="8" />
              </div>
              <p v-else-if="status === 'error' || searchFailed" class="project-overview__state project-overview__state--text">
                {{ message('workspace.projectOverview.loadFailed') }}
              </p>
              <p v-else-if="rows.length === 0" class="project-overview__state project-overview__state--text">
                {{ message('workspace.projectOverview.conversations.empty') }}
              </p>
              <div v-else-if="sortedRows.length === 0" class="project-overview__state project-overview__state--text">
                <span>{{ message('workspace.projectOverview.conversations.noMatch') }}</span>
                <BaseButton variant="plain" size="sm" class="project-overview__clear-all" @click="clearFilters">
                  {{ message('workspace.projectOverview.clearFilter') }}
                </BaseButton>
              </div>

              <div v-else role="rowgroup">
                <div
                  v-for="(row, index) in sortedRows"
                  :key="row.conversation_id"
                  class="project-overview__row project-conversations__row"
                  :class="{ 'is-selected': row.conversation_id === selectedId }"
                  :data-conversation-id="row.conversation_id"
                  role="row"
                  tabindex="0"
                  :aria-selected="row.conversation_id === selectedId"
                  @click="selectedId = row.conversation_id"
                  @focus="selectedId = row.conversation_id"
                  @dblclick="actions.open(row.conversation_id)"
                  @keydown.enter.self="actions.open(row.conversation_id)"
                  @keydown.up.self.prevent="moveSelection(index, -1)"
                  @keydown.down.self.prevent="moveSelection(index, 1)"
                >
                  <div class="project-overview__cell project-overview__cell--name" role="cell">
                    <button
                      type="button"
                      tabindex="-1"
                      class="project-overview__name"
                      @click.stop="actions.open(row.conversation_id)"
                      @dblclick.stop
                    >
                      {{ titleText(row) }}
                    </button>
                    <PinIcon
                      v-if="row.is_pinned"
                      class="project-conversations__pin"
                      :aria-label="message('workspace.projectOverview.conversations.pinned')"
                    />
                  </div>
                  <div class="project-overview__cell project-conversations__muted" role="cell">
                    <span>{{ repliedAgentsText(row) ?? '—' }}</span>
                  </div>
                  <div class="project-overview__cell project-conversations__numeric" role="cell">
                    <span>{{ row.turn_count }}</span>
                  </div>
                  <div class="project-overview__cell project-conversations__numeric" role="cell">
                    <span :class="{ 'project-conversations__muted': row.changed_document_count === 0 }">
                      {{ row.changed_document_count === 0 ? '—' : row.changed_document_count }}
                    </span>
                  </div>
                  <div class="project-overview__cell" role="cell">
                    <span
                      v-if="runningConversationIds.has(row.conversation_id)"
                      class="project-conversations__running"
                    >{{ message('workspace.projectOverview.conversations.running') }}</span>
                    <span v-else>{{ timeText(row.last_event_at) }}</span>
                  </div>
                  <div class="project-overview__cell project-conversations__numeric project-conversations__muted" role="cell">
                    <span>{{ row.storage === null ? '' : bytesText(projectConversationStorageBytes(row.storage)) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ProjectConversationDetail
        v-if="selectedRow"
        :row="selectedRow"
        :title="titleText(selectedRow)"
        :detail="detail"
        :detail-status="detailStatus"
        :detail-is-stale="detailIsStale"
        :excerpt="selectedExcerpt"
        :position="navigation.position.value"
        :replied-text="repliedAgentsText(selectedRow)"
        :selected-agent-text="agentText(selectedRow.selected_agent_id)"
        :subrun-count="selectedSubrunCount"
        :running="runningConversationIds.has(selectedRow.conversation_id)"
        :presentation="presentation"
        :actions="actions"
        @previous="navigation.previous"
        @next="navigation.next"
        @open-document="target => emit('open-document', target)"
        @remeasure="id => emit('remeasure', id)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, toRef, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';
import {
  BaseButton,
  CommandBar,
  CustomTextInput,
  SkeletonRows,
  ToolbarGroup,
  ToolbarMenuButton,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { ArrowSortIcon, FilterIcon, PinIcon, SearchIcon } from '@linnya/renderer-ui/icons';
import {
  PROJECT_CONVERSATIONS_SEARCH_LIMIT,
  type ProjectConversationRow,
  type ProjectConversationQueryOptions,
} from '@app/schemas';
import type { WorkspaceMessageKey } from '@/domains/workspace/definitions/workspaceMessages';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { formatStorageBytes } from '@app/localization';
import {
  DEFAULT_PROJECT_CONVERSATION_SORT,
  EMPTY_PROJECT_CONVERSATION_FILTERS,
  PROJECT_CONVERSATION_COLUMN_IDS,
  type ProjectConversationActions,
  type ProjectConversationActivityRange,
  type ProjectConversationColumnId,
  type ProjectConversationDocumentsFilter,
  type ProjectConversationFilters,
  type ProjectConversationSort,
} from '../definitions/projectConversations';
import type { ProjectOverviewDocumentTarget, ProjectOverviewPresentation } from '../definitions/projectOverview';
import type {
  ProjectConversationFilterField,
  ProjectFilterPanelRow,
  ProjectSortMenuChoice,
  ProjectTableHeaderMenuAction,
} from '../definitions/projectOverviewToolbar';
import {
  defaultProjectConversationSortDirection,
  formatProjectConversationActors,
  projectConversationActorFilterValues,
  projectConversationStorageBytes,
  projectConversationSubrunCount,
  sortProjectConversationsByAgentLabel,
} from '../functions/projectConversationRows';
import {
  clearProjectConversationFilterConditions,
  clearProjectConversationFilterField,
  countProjectConversationFilterConditions,
  isDefaultProjectConversationSort,
  isProjectConversationFilterFieldSet,
} from '../functions/projectConversationNavigation';
import { isExcerptShown } from '../functions/projectConversationExcerpt';
import { clampProjectConversationColumnWidth } from '../functions/projectConversationLayout';
import { PROJECT_OVERVIEW_COLUMN_GAP } from '../functions/projectOverviewLayout';
import { resolveProjectConversationActorName } from '../functions/projectOverviewPresentation';
import { applyProjectSortMenuChoice } from '../functions/projectOverviewToolbar';
import { useProjectConversationDetail } from '../orchestration/useProjectConversationDetail';
import { useProjectConversationNavigation } from '../orchestration/useProjectConversationNavigation';
import { useProjectConversationQuery } from '../orchestration/useProjectConversationQuery';
import { useProjectOverviewColumnResize } from '../orchestration/useProjectOverviewColumnResize';
import { useProjectConversationLayoutStore } from '../store/projectConversationLayoutStore';
import ProjectConversationDetail from './ProjectConversationDetail.vue';
import ProjectOverviewFilterPanel, { type ProjectOverviewFilterPanelLabels } from './ProjectOverviewFilterPanel.vue';
import ProjectOverviewHeaderCell from './ProjectOverviewHeaderCell.vue';

const props = defineProps<{
  projectId: string;
  rows: readonly ProjectConversationRow[];
  status: 'loading' | 'ready' | 'error';
  revision: number;
  presentation: ProjectOverviewPresentation;
  actions: ProjectConversationActions;
  runningConversationIds: ReadonlySet<string>;
  /** 对话页正在显示（组件用 v-show 保留，切走后仍挂着）；K / J 只在显示时响应。 */
  active: boolean;
}>();

const emit = defineEmits<{
  'open-document': [target: ProjectOverviewDocumentTarget];
  /** 存储变化（清理过程文件）后请视图重测这个对话。 */
  remeasure: [conversationId: string];
}>();

const ALL = '__all__';
const HEADER_ACTIONS: readonly ProjectTableHeaderMenuAction[] = ['asc', 'desc'];
const { workspaceMessage: message, currentLocale } = useWorkspaceLocalization();
const projectIdRef = toRef(props, 'projectId');
const revisionRef = toRef(props, 'revision');
const { historyTime, now: historyClock } = useHistoryTime();
const calendarDay = computed(() => new Date(historyClock.value).toDateString());
const queryRefreshKey = computed(() => [props.rows, calendarDay.value]);

const filters = ref<ProjectConversationFilters>({ ...EMPTY_PROJECT_CONVERSATION_FILTERS });
const sort = ref<ProjectConversationSort>(DEFAULT_PROJECT_CONVERSATION_SORT);
const query = computed({
  get: () => filters.value.query,
  set: value => { filters.value = { ...filters.value, query: value }; },
});
const queryOptions = computed<ProjectConversationQueryOptions>(() => ({
  ...filters.value,
  agent: filters.value.agent === '' ? 'default' : filters.value.agent,
  sort: sort.value.key === 'agent' ? 'activity' : sort.value.key,
  direction: sort.value.key === 'agent' ? 'desc' : sort.value.direction,
}));
const { result: queryResult, failed: searchFailed, loading: queryLoading } = useProjectConversationQuery(
  projectIdRef, queryOptions, queryRefreshKey,
);
const searchTruncated = computed(() => queryResult.value?.truncated ?? false);
const matches = computed(() => new Map(Object.entries(queryResult.value?.excerpts ?? {})));

watch(projectIdRef, () => { filters.value = { ...EMPTY_PROJECT_CONVERSATION_FILTERS }; });

function agentText(agentId: string | null): string {
  return props.presentation.agentName(agentId);
}
/** Agent 列、筛选菜单和详情“回复过”共用：发起入口（Linnya CLI）与 Agent 同在一个取值空间。 */
function actorText(actorId: string | null): string {
  return resolveProjectConversationActorName(actorId, agentText, message);
}
const listSeparator = computed(() => message('workspace.projectOverview.condition.join'));
function repliedAgentsText(row: ProjectConversationRow): string | null {
  return formatProjectConversationActors(row, actorText, listSeparator.value);
}
function titleText(row: ProjectConversationRow): string {
  return row.title.trim() || message('workspace.projectOverview.untitledConversation');
}
function timeText(timestamp: number): string {
  return historyTime(timestamp);
}
function bytesText(bytes: number): string {
  return formatStorageBytes(bytes, currentLocale.value);
}

const isFiltering = computed(() => (
  countProjectConversationFilterConditions(filters.value) > 0 || filters.value.query.trim().length > 0
));
const sortedRows = computed(() => {
  const rows = queryResult.value?.project_id === props.projectId ? queryResult.value.conversations : [];
  // 插件显示名仅由 Renderer 贡献；保留这一个展示排序，CLI 不冒用 ID 代替它。
  return sort.value.key === 'agent'
    ? sortProjectConversationsByAgentLabel(rows, sort.value.direction, row => repliedAgentsText(row) ?? '')
    : rows;
});

function clearFilters(): void {
  filters.value = { ...EMPTY_PROJECT_CONVERSATION_FILTERS };
}

// “筛选”弹层：Agent、最近活动、改过的文档各一行。
const filterCount = computed(() => countProjectConversationFilterConditions(filters.value));
const filterPanelLabels = computed<ProjectOverviewFilterPanelLabels>(() => ({
  clearRow: label => message('workspace.projectOverview.filterPanel.clearRow', { label }),
  clearCondition: text => message('workspace.projectOverview.filterPanel.clearCondition', { text }),
  fixedHeading: message('workspace.projectOverview.filterPanel.fixedHeading'),
  clearAll: message('workspace.projectOverview.filterPanel.clearAll'),
}));
const filterRows = computed<ProjectFilterPanelRow<ProjectConversationFilterField>[]>(() => [
  {
    id: 'agent',
    label: message('workspace.projectOverview.conversations.filter.agent'),
    value: filters.value.agent ?? ALL,
    options: agentOptions.value,
    set: isProjectConversationFilterFieldSet(filters.value, 'agent'),
  },
  {
    id: 'activity',
    label: message('workspace.projectOverview.conversations.filter.activity'),
    value: filters.value.activity,
    options: activityOptions.value,
    set: isProjectConversationFilterFieldSet(filters.value, 'activity'),
  },
  {
    id: 'documents',
    label: message('workspace.projectOverview.conversations.filter.documents'),
    value: filters.value.documents,
    options: documentsOptions.value,
    set: isProjectConversationFilterFieldSet(filters.value, 'documents'),
  },
]);
function setFilterField(field: ProjectConversationFilterField, value: string): void {
  switch (field) {
    case 'agent': setAgentFilter(value); return;
    case 'activity': setActivityFilter(value); return;
    case 'documents': setDocumentsFilter(value); return;
  }
}
function clearFilterConditions(): void {
  filters.value = clearProjectConversationFilterConditions(filters.value);
}
function clearFilterField(field: ProjectConversationFilterField): void {
  filters.value = clearProjectConversationFilterField(filters.value, field);
}

const agentOptions = computed<CustomSelectOption<string>[]>(() => {
  const agents = projectConversationActorFilterValues(props.rows)
    .map(actor => ({ value: actor, text: actorText(actor || null) }))
    .sort((left, right) => left.text.localeCompare(right.text, currentLocale.value));
  return [
    { value: ALL, text: message('workspace.projectOverview.conversations.filter.agentAll') },
    { isSeparator: true },
    ...agents,
  ];
});
function setAgentFilter(value: string): void {
  filters.value = { ...filters.value, agent: value === ALL ? null : value };
}

const ACTIVITY_RANGES: readonly { readonly value: ProjectConversationActivityRange; readonly key: WorkspaceMessageKey }[] = [
  { value: 'any', key: 'workspace.projectOverview.filter.modifiedAll' },
  { value: 'today', key: 'workspace.projectOverview.filter.today' },
  { value: 'week', key: 'workspace.projectOverview.filter.week' },
  { value: 'month', key: 'workspace.projectOverview.filter.month' },
];
const activityOptions = computed<CustomSelectOption<string>[]>(() => ACTIVITY_RANGES.flatMap((range, index) => [
  { value: range.value, text: message(range.key) },
  ...(index === 0 ? [{ isSeparator: true }] : []),
]));
function setActivityFilter(value: string): void {
  filters.value = { ...filters.value, activity: ACTIVITY_RANGES.find(item => item.value === value)?.value ?? 'any' };
}

const DOCUMENT_FILTERS: readonly { readonly value: ProjectConversationDocumentsFilter; readonly key: WorkspaceMessageKey }[] = [
  { value: 'any', key: 'workspace.projectOverview.conversations.filter.documentsAll' },
  { value: 'changed', key: 'workspace.projectOverview.conversations.filter.documentsChanged' },
  { value: 'unchanged', key: 'workspace.projectOverview.conversations.filter.documentsUnchanged' },
];
const documentsOptions = computed<CustomSelectOption<string>[]>(() => DOCUMENT_FILTERS.flatMap((item, index) => [
  { value: item.value, text: message(item.key) },
  ...(index === 0 ? [{ isSeparator: true }] : []),
]));
function setDocumentsFilter(value: string): void {
  filters.value = { ...filters.value, documents: DOCUMENT_FILTERS.find(item => item.value === value)?.value ?? 'any' };
}

function columnMessageKey(column: ProjectConversationColumnId): WorkspaceMessageKey {
  switch (column) {
    case 'title': return 'workspace.projectOverview.conversations.column.title';
    case 'agent': return 'workspace.projectOverview.conversations.column.agent';
    case 'turns': return 'workspace.projectOverview.conversations.column.turns';
    case 'documents': return 'workspace.projectOverview.conversations.column.documents';
    case 'activity': return 'workspace.projectOverview.conversations.column.activity';
    case 'storage': return 'workspace.projectOverview.conversations.column.storage';
  }
}

// 排序：列头菜单与工具条“排序”菜单同一份状态；默认（最近活动倒序）不点亮。
const sortIsDefault = computed(() => isDefaultProjectConversationSort(sort.value));
const sortButtonLabel = computed(() => (sortIsDefault.value
  ? message('workspace.projectOverview.toolbar.sort')
  : message('workspace.projectOverview.toolbar.sortByDirection', {
      column: message(columnMessageKey(sort.value.key)),
      direction: message(sort.value.direction === 'asc'
        ? 'workspace.projectOverview.columns.menu.asc'
        : 'workspace.projectOverview.columns.menu.desc'),
    })));
const sortOptions = computed<CustomSelectOption<ProjectSortMenuChoice<ProjectConversationColumnId>>[]>(() => [
  ...PROJECT_CONVERSATION_COLUMN_IDS.map(column => ({ value: column, text: message(columnMessageKey(column)) })),
  { isSeparator: true },
  { value: 'asc', text: message('workspace.projectOverview.columns.menu.asc') },
  { value: 'desc', text: message('workspace.projectOverview.columns.menu.desc') },
]);
function chooseSort(choice: ProjectSortMenuChoice<ProjectConversationColumnId>): void {
  sort.value = applyProjectSortMenuChoice(sort.value, choice, defaultProjectConversationSortDirection);
}
function runHeaderAction(key: ProjectConversationColumnId, action: ProjectTableHeaderMenuAction): void {
  // 对话表不能隐藏列，菜单里只有升序、降序。
  if (action === 'asc' || action === 'desc') sort.value = { key, direction: action };
}

// 列宽：与文件页同一套拖动与上下限，双击分隔线恢复默认；总宽超过可视区时水平滚动。
const layoutStore = useProjectConversationLayoutStore();
const columnResize = useProjectOverviewColumnResize<ProjectConversationColumnId>({
  width: id => layoutStore.widths[id],
  clamp: clampProjectConversationColumnWidth,
  commit: (id, width) => layoutStore.resizeColumn(id, width),
});
const tableStyle = computed(() => {
  const widths = PROJECT_CONVERSATION_COLUMN_IDS.map(id => columnResize.draftWidths.value[id] ?? layoutStore.widths[id]);
  const gaps = PROJECT_OVERVIEW_COLUMN_GAP * (widths.length - 1);
  return {
    '--project-overview-columns': widths.map(width => `${width}px`).join(' '),
    '--project-overview-table-min-width': `${widths.reduce((sum, width) => sum + width, 0) + gaps}px`,
  };
});

const scrollHostRef = ref<HTMLElement | null>(null);
const scrollMountRef = ref<HTMLElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const overlayScroll = useOverlayScrollViewport({
  bindings: { hostRef: scrollHostRef, viewportMountRef: scrollMountRef, viewportRef: scrollRef },
  options: { overflow: { x: 'scroll', y: 'scroll' } },
});
onMounted(() => overlayScroll.init());

// 选中：默认选中第一行，详情栏始终有内容；选中的对话被筛掉或删掉时改选第一行。
const selectedId = ref<string | null>(null);
watch(sortedRows, list => {
  if (selectedId.value !== null && list.some(row => row.conversation_id === selectedId.value)) return;
  selectedId.value = list[0]?.conversation_id ?? null;
}, { immediate: true });
const selectedRow = computed(() => sortedRows.value.find(row => row.conversation_id === selectedId.value) ?? null);
// 查询结果携带项目归属，选择必须从同一结果派生，不能在切项目时拼接新项目与旧对话 ID。
const selectedRequest = computed(() => selectedRow.value && queryResult.value ? {
  project_id: queryResult.value.project_id,
  conversation_id: selectedRow.value.conversation_id,
} : null);
const { detail, status: detailStatus } = useProjectConversationDetail(selectedRequest, revisionRef);
// 改选后新详情到达前仍显示上一个对话的详情（原地替换，不闪空）；读得慢时由样式延迟变淡，提示内容未更新。
const detailIsStale = computed(() => detail.value !== null && detail.value.conversation_id !== selectedId.value);
const selectedSubrunCount = computed(() => projectConversationSubrunCount(detail.value?.subagents ?? []));
const selectedExcerpt = computed(() => {
  const excerpt = selectedId.value && filters.value.query.trim() ? matches.value?.get(selectedId.value) ?? null : null;
  return excerpt && !isExcerptShown(excerpt, [detail.value?.first_question, detail.value?.last_answer]) ? excerpt : null;
});

function rowElement(conversationId: string): HTMLElement | null {
  return scrollRef.value?.querySelector<HTMLElement>(`[data-conversation-id="${CSS.escape(conversationId)}"]`) ?? null;
}

function moveSelection(index: number, offset: -1 | 1): void {
  const target = sortedRows.value[index + offset];
  if (!target) return;
  selectedId.value = target.conversation_id;
  void nextTick(() => rowElement(target.conversation_id)?.focus());
}

// 详情栏的上一个 / 下一个与 K / J：按表格里看到的顺序走；换过去后把这一行滚进可视区（不抢焦点）。
const navigation = useProjectConversationNavigation({
  rows: sortedRows,
  selectedId,
  active: toRef(props, 'active'),
  onMoved: id => { void nextTick(() => rowElement(id)?.scrollIntoView({ block: 'nearest' })); },
});
</script>
