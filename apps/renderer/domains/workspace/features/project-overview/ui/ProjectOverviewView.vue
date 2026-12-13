<!--
  项目概览：文件、对话两页。文件页是项目里所有文件的一览表：页头、工具条固定，表头吸顶，表体按行虚拟渲染。
  文件页另有保存的筛选那一排与看板布局。对话页见 ProjectConversationsPanel。
  打开文件、对话、知识库设置和对话的写操作交给页面装配层；保存的筛选与看板改值经本 feature 的网关。
  本组件只装配：页头（ProjectOverviewPageHeader）、表格（ProjectOverviewFilesTable）、看板（ProjectOverviewBoardArea）、
  预览抽屉（ProjectOverviewPeekDrawer）；筛选文字在 useProjectOverviewFilterFields，看板流程在 useProjectOverviewBoardView。
-->
<template>
  <section class="project-overview">
    <header class="project-overview__top">
      <ProjectOverviewPageHeader
        :project-name="displayProjectName"
        :stats-text="page === 'files' ? statsText : page === 'conversations' ? conversationStatsText : ''"
        :knowledge-base-available="knowledgeBaseAvailable"
        :knowledge-base-count="knowledgeBaseCount"
        :tabs="tabs"
        :page="page"
        @open-knowledge-base="emit('open-knowledge-base')"
        @select-page="setPage"
      />

      <ProjectSavedFiltersBar
        v-show="page === 'files'"
        :pinned="savedFilters.pinned.value"
        :suggestions="savedFilters.suggestions.value"
        :active-id="activeFilterId"
        :labels="savedFiltersBarLabels"
        :summary="savedFilterSummary"
        @select="selectSavedFilter"
        @rename="startRename"
        @remove="removeSavedFilter"
        @pin="pinSavedFilter"
      />

      <ProjectOverviewFilesToolbar
        v-show="page === 'files'"
        v-model:query="query"
        :filter-rows="filterRows"
        :fixed-conditions="fixedConditions"
        :filter-count="filterCount"
        :sort="sort"
        :sort-keys="sortKeys"
        :view-kind="view.kind"
        :group-field="boardField"
        :group-options="groupFieldOptions"
        :layout="layoutStore.layout"
        :save-state="saveState"
        :result-count="isFiltering && status === 'ready' ? sortedRows.length : null"
        @filter-change="setFilterField"
        @filter-clear="clearFilterField"
        @condition-clear="removeCondition"
        @clear-all="clearFilterConditions"
        @sort="chooseSort"
        @group="setGroupBy"
        @view-kind="setViewKind"
        @save="startSave"
        @save-changes="saveChanges"
        @column-toggle="layoutStore.toggleColumn"
        @column-move="layoutStore.moveColumn"
        @column-reset="layoutStore.reset"
      />
      <p v-if="page === 'files' && searchFailed" class="project-overview__hint" role="status">
        {{ workspaceMessage('workspace.projectOverview.searchFailed') }}
      </p>
      <p v-if="page === 'files' && fieldMatchFailure" class="project-overview__hint" role="status">
        {{ workspaceMessage('workspace.projectOverview.fieldMatchFailed', { message: fieldMatchFailure }) }}
      </p>
      <p v-if="page === 'files' && actionError" class="project-overview__hint project-overview__hint--error" role="alert">
        {{ actionError }}
      </p>
      <p v-if="page === 'files' && searchTruncated" class="project-overview__hint">
        {{ workspaceMessage('workspace.projectOverview.searchTruncated', { count: PROJECT_OVERVIEW_CONTENT_SEARCH_MAX_MATCHES }) }}
      </p>
    </header>

    <div
      v-show="page === 'files'"
      ref="scrollHostRef"
      class="project-overview__scroll-host"
      data-overlay-scroll-theme="linnya"
    >
      <div ref="scrollMountRef" class="project-overview__scroll" data-overlayscrollbars-initialize>
        <ProjectOverviewBoardArea
          v-if="view.kind === 'board'"
          :status="status"
          :field="boardField"
          :fields="fields"
          :lanes="board.lanes"
          :excluded="board.excluded"
          :is-empty="boardIsEmpty"
          :when-text="rowText.boardWhenText"
          @open="openRow"
          @peek="openPeek"
          @move="moveCard"
          @manage-schema="openSchemaModal"
          @back-to-table="setViewKind('table')"
        />
        <ProjectOverviewFilesTable
          v-else
          v-model:sort="sort"
          :rows="sortedRows"
          :total-count="allRows.length"
          :status="status"
          :selected-document-id="selectedDocumentId"
          :presentation="presentation"
          :row-text="rowText"
          :get-scroll-element="getScrollElement"
          @select="row => { selectedDocumentId = row.documentId; }"
          @open="openRow"
          @open-conversation="conversationId => emit('open-conversation', conversationId)"
          @clear-filters="clearFilters"
        />
      </div>
    </div>

    <ProjectConversationsPanel
      v-if="conversationsMounted"
      v-show="page === 'conversations'"
      :project-id="projectId"
      :rows="conversationRows"
      :status="conversationStatus"
      :revision="conversationRevision"
      :presentation="presentation"
      :actions="conversationActions"
      :running-conversation-ids="runningConversationIds"
      :active="page === 'conversations'"
      @open-document="target => emit('open-document', target)"
      @remeasure="remeasureConversation"
    />

    <slot v-if="page !== 'files' && page !== 'conversations'" name="extension-page" :page-id="page" />

    <ProjectSaveFilterPopover
      :open="saveDialog !== null"
      :anchor="saveDialog?.anchor ?? null"
      :align="saveDialog?.mode === 'rename' ? 'start' : 'end'"
      :title="saveDialog?.mode === 'rename'
        ? workspaceMessage('workspace.projectOverview.savedFilters.dialog.renameTitle')
        : workspaceMessage('workspace.projectOverview.savedFilters.dialog.title')"
      :initial-name="saveDialog?.initialName ?? ''"
      :placeholder="workspaceMessage('workspace.projectOverview.savedFilters.dialog.namePlaceholder')"
      :primary-text="saveDialog?.mode === 'rename'
        ? workspaceMessage('workspace.projectOverview.savedFilters.dialog.rename')
        : workspaceMessage('workspace.projectOverview.savedFilters.dialog.save')"
      :cancel-text="workspaceMessage('workspace.projectOverview.savedFilters.dialog.cancel')"
      :hint="saveDialog?.mode === 'create' ? workspaceMessage('workspace.projectOverview.savedFilters.dialog.hint') : null"
      :duplicate-notice="saveDialog?.duplicate
        ? workspaceMessage('workspace.projectOverview.savedFilters.dialog.duplicate', { name: saveDialog.duplicate.name })
        : null"
      :open-duplicate-text="saveDialog?.duplicate
        ? workspaceMessage('workspace.projectOverview.savedFilters.dialog.openExisting', { name: saveDialog.duplicate.name })
        : ''"
      :save-anyway-text="workspaceMessage('workspace.projectOverview.savedFilters.dialog.saveAnyway')"
      @submit="submitSaveDialog"
      @open-duplicate="openDuplicate"
      @cancel="saveDialog = null"
    />

    <SemanticSchemaModal
      v-if="schemaModalMounted"
      :is-visible="schemaModalOpen"
      :current-project-id="projectId"
      :agent-name="presentation.agentName"
      @close="schemaModalOpen = false"
      @changed="handleSchemaChanged"
      @open-document="openSchemaDocument"
    />

    <ProjectOverviewPeekDrawer
      :row="peekRow"
      :field="boardField"
      :option-id="peekFieldOptionId"
      @open="openRow"
      @close="closePeek"
      @set-field="setPeekFieldValue"
    >
      <template #preview="{ row }">
        <slot name="peek-preview" :target="{ documentId: row.documentId, projectId }" :row="row" />
      </template>
    </ProjectOverviewPeekDrawer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, toRef, watch } from 'vue';
import { formatStorageBytes, useHistoryTime } from '@app/localization';
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';
import { useEscapeLayer, useTimer } from '@linnya/renderer-ui';
import type { SemanticSchemaOverview } from '@app/schemas';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import SemanticSchemaModal from '@/domains/workspace/features/semantic-schema/ui/SemanticSchemaModal.vue';
import {
  DEFAULT_PROJECT_OVERVIEW_SORT,
  DEFAULT_PROJECT_OVERVIEW_VIEW,
  EMPTY_PROJECT_OVERVIEW_FILTERS,
  type ProjectOverviewDocumentTarget,
  type ProjectOverviewFilters,
  type ProjectOverviewPresentation,
  type ProjectOverviewRow,
  type ProjectOverviewSort,
  type ProjectOverviewSortKey,
  type ProjectOverviewView,
} from '../definitions/projectOverview';
import type {
  ProjectConversationActions,
  ProjectOverviewExtensionTab,
  ProjectOverviewPageTab,
} from '../definitions/projectConversations';
import type { ProjectSortMenuChoice } from '../definitions/projectOverviewToolbar';
import { projectConversationsTotalBytes } from '../functions/projectConversationRows';
import { isProjectOverviewFiltering, pruneProjectOverviewFiltersForSchema } from '../functions/projectOverviewFilterFields';
import { projectOverviewHeaderColumnIds } from '../functions/projectOverviewLayout';
import { defaultProjectOverviewSortDirection, formatProjectOverviewCharacters } from '../functions/projectOverviewPresentation';
import { filterProjectOverviewRows, sortProjectOverviewRows } from '../functions/projectOverviewRows';
import { applyProjectSortMenuChoice } from '../functions/projectOverviewToolbar';
import { useProjectConversationsData } from '../orchestration/useProjectConversationsData';
import { useProjectFieldMatches } from '../orchestration/useProjectFieldMatches';
import { useProjectOverviewBoardView } from '../orchestration/useProjectOverviewBoardView';
import {
  PROJECT_OVERVIEW_CONTENT_SEARCH_MAX_MATCHES,
  useProjectOverviewContentSearch,
} from '../orchestration/useProjectOverviewContentSearch';
import { useProjectOverviewData } from '../orchestration/useProjectOverviewData';
import { useProjectOverviewSavedFilterState } from '../orchestration/useProjectOverviewSavedFilterState';
import { useProjectOverviewSelection } from '../orchestration/useProjectOverviewSelection';
import { useProjectOverviewLayoutStore } from '../store/projectOverviewLayoutStore';
import ProjectConversationsPanel from './ProjectConversationsPanel.vue';
import ProjectOverviewBoardArea from './ProjectOverviewBoardArea.vue';
import ProjectOverviewFilesTable from './ProjectOverviewFilesTable.vue';
import ProjectOverviewFilesToolbar from './ProjectOverviewFilesToolbar.vue';
import ProjectOverviewPageHeader from './ProjectOverviewPageHeader.vue';
import ProjectOverviewPeekDrawer from './ProjectOverviewPeekDrawer.vue';
import ProjectSaveFilterPopover from './ProjectSaveFilterPopover.vue';
import ProjectSavedFiltersBar, { type ProjectSavedFiltersBarLabels } from './ProjectSavedFiltersBar.vue';
import { useProjectOverviewFilterFields } from './useProjectOverviewFilterFields';
import { useProjectOverviewRowPresentation } from './useProjectOverviewRowPresentation';

const props = defineProps<{
  projectId: string;
  projectName: string | null;
  extensionTabs: readonly ProjectOverviewExtensionTab[];
  knowledgeBaseCount: number | null;
  knowledgeBaseAvailable: boolean;
  presentation: ProjectOverviewPresentation;
  conversationActions: ProjectConversationActions;
  /** 本窗口观察到正在回复的对话。 */
  runningConversationIds: ReadonlySet<string>;
  /** 对话历史（新对话、改名、置顶、删除、新回复）的签名；变化时重读对话列表。 */
  conversationHistoryKey: string;
}>();

const emit = defineEmits<{
  'open-document': [target: ProjectOverviewDocumentTarget];
  'open-conversation': [conversationId: string];
  'open-knowledge-base': [];
}>();

const { workspaceMessage, currentLocale } = useWorkspaceLocalization();
const layoutStore = useProjectOverviewLayoutStore();
const projectIdRef = toRef(props, 'projectId');
const { rows, fields, folderCount, characterCount, status, revision, refreshDocuments, reloadAll } = useProjectOverviewData(projectIdRef);

const { page, setPage, conversationsMounted } = useProjectOverviewSelection(projectIdRef, toRef(props, 'extensionTabs'));

const {
  rows: conversationRows,
  status: conversationStatus,
  revision: conversationRevision,
  remeasure: remeasureConversation,
} = useProjectConversationsData(
  projectIdRef,
  toRef(props, 'conversationHistoryKey'),
  computed(() => page.value === 'conversations'),
);
const conversationStatsText = computed(() => {
  if (conversationStatus.value !== 'ready') return '';
  const total = projectConversationsTotalBytes(conversationRows.value);
  return [
    workspaceMessage('workspace.projectOverview.conversations.stats.count', { count: conversationRows.value.length }),
    total === null
      ? workspaceMessage('workspace.projectOverview.conversations.stats.measuring')
      : workspaceMessage('workspace.projectOverview.conversations.stats.storage', { size: formatStorageBytes(total, currentLocale.value) }),
  ].join(' · ');
});
const tabs = computed<ProjectOverviewPageTab[]>(() => [
  { id: 'files', label: workspaceMessage('workspace.projectOverview.page.files'), count: status.value === 'ready' ? allRows.value.length : null },
  { id: 'conversations', label: workspaceMessage('workspace.projectOverview.page.conversations'), count: conversationStatus.value === 'ready' ? conversationRows.value.length : null },
  ...props.extensionTabs,
]);

const filters = ref<ProjectOverviewFilters>({ ...EMPTY_PROJECT_OVERVIEW_FILTERS });
const sort = ref<ProjectOverviewSort>(DEFAULT_PROJECT_OVERVIEW_SORT);
const view = ref<ProjectOverviewView>(DEFAULT_PROJECT_OVERVIEW_VIEW);
const query = computed({
  get: () => filters.value.query,
  set: value => { filters.value = { ...filters.value, query: value }; },
});
const { matches: contentMatches, truncated: searchTruncated, failed: searchFailed } = useProjectOverviewContentSearch(projectIdRef, query, revision);

// 换项目时回到全部文件的原样；选中的行也不再属于眼前的表格。
const selectedDocumentId = ref<string | null>(null);
watch(projectIdRef, () => {
  filters.value = { ...EMPTY_PROJECT_OVERVIEW_FILTERS };
  sort.value = DEFAULT_PROJECT_OVERVIEW_SORT;
  view.value = DEFAULT_PROJECT_OVERVIEW_VIEW;
  actionError.value = null;
  selectedDocumentId.value = null;
});

// 写入失败（保存筛选、看板改值）的一句提示，几秒后自动消失。
const actionError = ref<string | null>(null);
const actionErrorTimer = useTimer();
function reportError(message: string): void {
  actionError.value = message;
  actionErrorTimer.start(() => { actionError.value = null; }, 6_000);
}

const { matches: fieldMatches, failure: fieldMatchFailure } = useProjectFieldMatches(
  projectIdRef,
  computed(() => filters.value.where),
  revision,
);

const {
  savedFilters,
  activeFilterId,
  saveState,
  saveDialog,
  select: selectSavedFilter,
  startSave: openSaveDialog,
  startRename,
  submitSaveDialog,
  openDuplicate,
  saveChanges,
  remove: removeSavedFilter,
  pin: pinSavedFilter,
  reloadAfterSchemaChange,
} = useProjectOverviewSavedFilterState({
  projectId: projectIdRef,
  filters,
  sort,
  view,
  reportError,
  saveFailedMessage: () => workspaceMessage('workspace.projectOverview.savedFilters.saveFailed'),
});

// 相对时间与“最近 N 天”筛选共用一个时钟，见 useHistoryTime。
const { historyTime, now: historyClock } = useHistoryTime();
const now = computed(() => new Date(historyClock.value));

const displayProjectName = computed(() => (
  props.projectName?.trim() || workspaceMessage('workspace.projectOverview.untitledProject')
));

const allRows = computed(() => [...rows.value.values()]);
const statsText = computed(() => {
  const parts = [workspaceMessage('workspace.projectOverview.stats.documents', { count: allRows.value.length })];
  if (folderCount.value !== null) {
    parts.push(workspaceMessage('workspace.projectOverview.stats.folders', { count: folderCount.value }));
  }
  if (characterCount.value !== null) {
    parts.push(workspaceMessage('workspace.projectOverview.stats.characters', {
      count: formatProjectOverviewCharacters(characterCount.value, currentLocale.value),
    }));
  }
  return status.value === 'ready' ? parts.join(' · ') : '';
});

const rowText = useProjectOverviewRowPresentation({
  presentation: () => props.presentation,
  sourceColumnShown: () => layoutStore.layout.columns.some(column => column.visible && column.id === 'source'),
  historyTime,
  workspaceMessage,
});

const isFiltering = computed(() => isProjectOverviewFiltering(filters.value));
const sortedRows = computed(() => {
  const filtered = filterProjectOverviewRows(allRows.value, filters.value, {
    now: now.value,
    contentMatches: contentMatches.value,
    fieldMatches: fieldMatches.value,
  });
  return sortProjectOverviewRows(filtered, sort.value, { typeLabel: rowText.typeLabel, sourceLabel: rowText.creatorActorText });
});

// “筛选”弹层、字段条件与保存的筛选的文字。
const {
  filterCount,
  filterRows,
  fixedConditions,
  savedFilterSummary,
  defaultSaveName,
  setFilterField,
  clearFilterField,
  clearFilterConditions,
  removeCondition,
  clearFilters,
} = useProjectOverviewFilterFields({
  filters,
  rows: allRows,
  fields,
  presentation: () => props.presentation,
  typeLabel: rowText.typeLabel,
  workspaceMessage,
  currentLocale,
  onManageTags: openSchemaModal,
});

const savedFiltersBarLabels = computed<ProjectSavedFiltersBarLabels>(() => ({
  ariaLabel: workspaceMessage('workspace.projectOverview.savedFilters.label'),
  allFiles: workspaceMessage('workspace.projectOverview.savedFilters.all'),
  more: count => workspaceMessage('workspace.projectOverview.savedFilters.more', { count }),
  suggestions: count => workspaceMessage('workspace.projectOverview.savedFilters.suggestions', { count }),
  suggestionActive: name => workspaceMessage('workspace.projectOverview.savedFilters.suggestionActive', { name }),
  pin: workspaceMessage('workspace.projectOverview.savedFilters.pin'),
  suggestionsFooter: workspaceMessage('workspace.projectOverview.savedFilters.suggestionsFooter'),
  rename: workspaceMessage('workspace.projectOverview.savedFilters.menu.rename'),
  remove: workspaceMessage('workspace.projectOverview.savedFilters.menu.delete'),
}));

function startSave(anchor: HTMLElement): void {
  openSaveDialog(anchor, defaultSaveName(view.value.kind === 'board'
    ? workspaceMessage('workspace.projectOverview.layout.board')
    : workspaceMessage('workspace.projectOverview.savedFilters.defaultName')));
}

// 布局：表格 / 看板，以及看板卡片的侧边预览。
const {
  groupFieldOptions,
  boardField,
  setViewKind,
  setGroupBy,
  board,
  boardIsEmpty,
  moveCard,
  peekRow,
  peekFieldOptionId,
  openPeek,
  closePeek,
  setPeekFieldValue,
} = useProjectOverviewBoardView({
  projectId: projectIdRef,
  page,
  view,
  fields,
  rows: sortedRows,
  rowsById: rows,
  refreshDocuments,
  reportError,
  messages: {
    unset: () => workspaceMessage('workspace.projectOverview.board.unset'),
    moveConflict: () => workspaceMessage('workspace.projectOverview.board.moveConflict'),
    moveFailed: (value, message) => workspaceMessage('workspace.projectOverview.board.moveFailed', { value, message }),
  },
});

// 标签管理弹窗：第一次打开时才挂载。
const schemaModalMounted = ref(false);
const schemaModalOpen = ref(false);
function openSchemaModal(): void {
  schemaModalMounted.value = true;
  schemaModalOpen.value = true;
}

useEscapeLayer({
  active: computed(() => peekRow.value !== null && !schemaModalOpen.value),
  onEscape: (event) => {
    event.preventDefault();
    closePeek();
  },
});

/**
 * 标签或字段本身改了：文档的标签和字段整份重读，保存的筛选重读（Backend 已一并改写）；
 * 界面上临时的条件里引用了已删除的标签或字段时去掉。
 */
function handleSchemaChanged(overview: SemanticSchemaOverview): void {
  reloadAll();
  void reloadAfterSchemaChange().then(() => {
    const pruned = pruneProjectOverviewFiltersForSchema(filters.value, overview);
    if (pruned !== null) filters.value = pruned;
  }).catch((error: unknown) => console.error('[ProjectOverview] 重读保存的筛选失败:', error));
}

function openSchemaDocument(documentId: string): void {
  const row = rows.value.get(documentId);
  if (!row) return;
  schemaModalOpen.value = false;
  openRow(row);
}

// 排序菜单与表头用同一份列顺序：名称在前，其后是显示中的列。
const sortKeys = computed<ProjectOverviewSortKey[]>(() => projectOverviewHeaderColumnIds(layoutStore.layout));
function chooseSort(choice: ProjectSortMenuChoice<ProjectOverviewSortKey>): void {
  sort.value = applyProjectSortMenuChoice(sort.value, choice, defaultProjectOverviewSortDirection);
}

// 表格与看板共用一个整页滚动区，滚动条走共享的 OverlayScrollbars linnya 主题。
const scrollHostRef = ref<HTMLElement | null>(null);
const scrollMountRef = ref<HTMLElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const overlayScroll = useOverlayScrollViewport({
  bindings: { hostRef: scrollHostRef, viewportMountRef: scrollMountRef, viewportRef: scrollRef },
  options: { overflow: { x: 'scroll', y: 'scroll' } },
});
onMounted(() => overlayScroll.init());
const getScrollElement = (): HTMLElement | null => scrollRef.value ?? scrollMountRef.value;

function openRow(row: ProjectOverviewRow): void {
  emit('open-document', row);
}
</script>
