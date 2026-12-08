<!--
  文件页工具条：一条 CommandBar（自带 4px 内边距与 4px 按钮间距，不清零，按钮四周留缝）。
  左起：搜索（主操作，保留输入框）｜筛选 · 排序 · 显示的列（看板时换成“分列”）
  ｜右侧：结果数 · 保存筛选或“已改动 · 另存为新的 · 保存修改” ｜ 表格 / 看板。
  条件不常驻工具条，都在“筛选”弹层里；这里只显示条件个数。规则在 functions/projectOverviewToolbar。
-->
<template>
  <div class="project-overview__toolbar-row">
    <CommandBar class="project-overview-toolbar" :aria-label="workspaceMessage('workspace.projectOverview.toolbar.label')">
      <ToolbarGroup>
        <CustomTextInput
          :model-value="query"
          type="search"
          size="compact"
          clearable
          class="project-overview-toolbar__search"
          control-class="project-overview__search-input"
          :placeholder="workspaceMessage('workspace.projectOverview.searchPlaceholder')"
          :aria-label="workspaceMessage('workspace.projectOverview.searchPlaceholder')"
          @update:model-value="value => emit('update:query', value)"
        >
          <template #icon><SearchIcon /></template>
        </CustomTextInput>
      </ToolbarGroup>

      <ToolbarGroup class="project-overview-toolbar__rest">
        <ToolbarMenuButton
          :label="filterCount > 0
            ? workspaceMessage('workspace.projectOverview.toolbar.filterCount', { count: filterCount })
            : workspaceMessage('workspace.projectOverview.toolbar.filter')"
          :active="filterCount > 0"
          :arrow="false"
        >
          <FilterIcon />
          <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">
            {{ workspaceMessage('workspace.projectOverview.toolbar.filter') }}
          </span>
          <span v-if="filterCount > 0" class="project-overview-toolbar__count">{{ filterCount }}</span>
          <template #panel>
            <ProjectOverviewFilterPanel
              :rows="filterRows"
              :fixed="fixedConditions"
              :labels="filterPanelLabels"
              @change="(id, value) => emit('filter-change', id, value)"
              @clear="id => emit('filter-clear', id)"
              @clear-fixed="index => emit('condition-clear', index)"
              @clear-all="emit('clear-all')"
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
          @select="choice => emit('sort', choice)"
        >
          <ArrowSortIcon :direction="sortIsDefault ? 'both' : sort.direction === 'asc' ? 'up' : 'down'" />
          <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">
            {{ sortIsDefault ? workspaceMessage('workspace.projectOverview.toolbar.sort') : sortText }}
          </span>
        </ToolbarMenuButton>

        <ToolbarMenuButton
          v-if="viewKind === 'table'"
          :label="workspaceMessage('workspace.projectOverview.columns.button')"
          :arrow="false"
        >
          <EyeIcon :visible="true" />
          <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">
            {{ workspaceMessage('workspace.projectOverview.columns.button') }}
          </span>
          <template #panel>
            <ProjectOverviewColumnsPanel
              :layout="layout"
              @toggle="id => emit('column-toggle', id)"
              @move="(id, targetId) => emit('column-move', id, targetId)"
              @reset="emit('column-reset')"
            />
          </template>
        </ToolbarMenuButton>
        <!-- 没有可分列的单选字段时（看板空状态）不出现：空状态里已经说明了原因并给出入口。 -->
        <ToolbarMenuButton
          v-else-if="groupField !== null"
          :label="groupText"
          :active="true"
          :arrow="false"
          :options="groupMenuOptions"
          :model-value="groupField.id"
          :show-selected-checkmark="true"
          @select="chooseGroup"
        >
          <GroupListIcon />
          <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">{{ groupText }}</span>
        </ToolbarMenuButton>

        <div class="project-overview-toolbar__right">
          <span v-if="resultCount !== null" class="project-overview-toolbar__result" aria-live="polite">
            {{ workspaceMessage('workspace.projectOverview.resultCount', { count: resultCount }) }}
          </span>
          <ToolbarGroup v-if="saveState === 'new'">
            <span ref="saveAnchorRef" class="project-overview-toolbar__save-anchor">
              <ToolbarButton :label="workspaceMessage('workspace.projectOverview.savedFilters.save')" @click="emitSave">
                <SaveIcon />
                <span class="project-overview-toolbar__text">{{ workspaceMessage('workspace.projectOverview.savedFilters.save') }}</span>
              </ToolbarButton>
            </span>
          </ToolbarGroup>
          <ToolbarGroup v-else-if="saveState === 'changed'">
            <span ref="saveAnchorRef" class="project-overview-toolbar__save-anchor">
              <span class="project-overview-toolbar__changed">{{ workspaceMessage('workspace.projectOverview.savedFilters.changed') }}</span>
              <ToolbarButton :label="workspaceMessage('workspace.projectOverview.savedFilters.saveAsNew')" @click="emitSave">
                <span class="project-overview-toolbar__text">{{ workspaceMessage('workspace.projectOverview.savedFilters.saveAsNew') }}</span>
              </ToolbarButton>
              <!-- 确认动作用强调色文字，不用实底：工具条里不放实底按钮，和紧凑面板里的“确定”同一写法。 -->
              <ToolbarButton :label="workspaceMessage('workspace.projectOverview.savedFilters.saveChanges')" @click="emit('save-changes')">
                <span class="project-overview-toolbar__text project-overview-toolbar__text--accent">
                  {{ workspaceMessage('workspace.projectOverview.savedFilters.saveChanges') }}
                </span>
              </ToolbarButton>
            </span>
          </ToolbarGroup>
          <ToolbarGroup role="group" :aria-label="workspaceMessage('workspace.projectOverview.layout.label')">
            <ToolbarButton
              :label="workspaceMessage('workspace.projectOverview.layout.table')"
              :active="viewKind === 'table'"
              :aria-pressed="viewKind === 'table'"
              @click="emit('view-kind', 'table')"
            >
              <span class="project-overview-toolbar__text">{{ workspaceMessage('workspace.projectOverview.layout.table') }}</span>
            </ToolbarButton>
            <ToolbarButton
              :label="workspaceMessage('workspace.projectOverview.layout.board')"
              :active="viewKind === 'board'"
              :aria-pressed="viewKind === 'board'"
              @click="emit('view-kind', 'board')"
            >
              <span class="project-overview-toolbar__text">{{ workspaceMessage('workspace.projectOverview.layout.board') }}</span>
            </ToolbarButton>
          </ToolbarGroup>
        </div>
      </ToolbarGroup>
    </CommandBar>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  CommandBar,
  CustomTextInput,
  ToolbarButton,
  ToolbarGroup,
  ToolbarMenuButton,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { ArrowSortIcon, EyeIcon, FilterIcon, GroupListIcon, SaveIcon, SearchIcon } from '@linnya/renderer-ui/icons';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type {
  ProjectOverviewColumnId,
  ProjectOverviewLayout,
  ProjectOverviewSort,
  ProjectOverviewSortKey,
  ProjectOverviewViewKind,
} from '../definitions/projectOverview';
import type {
  ProjectFilterPanelFixedCondition,
  ProjectFilterPanelRow,
  ProjectOverviewFilterField,
  ProjectSortMenuChoice,
} from '../definitions/projectOverviewToolbar';
import { projectOverviewColumnMessageKey } from '../functions/projectOverviewPresentation';
import { isDefaultProjectOverviewSort } from '../functions/projectOverviewToolbar';
import ProjectOverviewColumnsPanel from './ProjectOverviewColumnsPanel.vue';
import ProjectOverviewFilterPanel, { type ProjectOverviewFilterPanelLabels } from './ProjectOverviewFilterPanel.vue';

const props = defineProps<{
  query: string;
  filterRows: readonly ProjectFilterPanelRow<ProjectOverviewFilterField>[];
  fixedConditions: readonly ProjectFilterPanelFixedCondition[];
  filterCount: number;
  sort: ProjectOverviewSort;
  /** 排序菜单里列出的列：与表头同一组（名称 + 显示着的列）。 */
  sortKeys: readonly ProjectOverviewSortKey[];
  viewKind: ProjectOverviewViewKind;
  groupField: { readonly id: string; readonly name: string } | null;
  groupOptions: readonly CustomSelectOption<string>[];
  layout: ProjectOverviewLayout;
  saveState: 'none' | 'new' | 'changed';
  /** 有条件或搜索时的结果数；没有时为 null，不显示。 */
  resultCount: number | null;
}>();

const emit = defineEmits<{
  'update:query': [value: string];
  'filter-change': [field: ProjectOverviewFilterField, value: string];
  'filter-clear': [field: ProjectOverviewFilterField];
  'condition-clear': [index: number];
  'clear-all': [];
  sort: [choice: ProjectSortMenuChoice<ProjectOverviewSortKey>];
  group: [fieldId: string];
  'view-kind': [kind: ProjectOverviewViewKind];
  save: [anchor: HTMLElement];
  'save-changes': [];
  'column-toggle': [id: ProjectOverviewColumnId];
  'column-move': [id: ProjectOverviewColumnId, targetId: ProjectOverviewColumnId];
  'column-reset': [];
}>();

const { workspaceMessage } = useWorkspaceLocalization();

const filterPanelLabels = computed<ProjectOverviewFilterPanelLabels>(() => ({
  clearRow: label => workspaceMessage('workspace.projectOverview.filterPanel.clearRow', { label }),
  clearCondition: text => workspaceMessage('workspace.projectOverview.filterPanel.clearCondition', { text }),
  fixedHeading: workspaceMessage('workspace.projectOverview.filterPanel.fixedHeading'),
  clearAll: workspaceMessage('workspace.projectOverview.filterPanel.clearAll'),
}));

const sortIsDefault = computed(() => isDefaultProjectOverviewSort(props.sort));
const sortColumnText = computed(() => workspaceMessage(projectOverviewColumnMessageKey(props.sort.key)));
const sortText = computed(() => workspaceMessage('workspace.projectOverview.toolbar.sortBy', { column: sortColumnText.value }));
const sortButtonLabel = computed(() => (sortIsDefault.value
  ? workspaceMessage('workspace.projectOverview.toolbar.sort')
  : workspaceMessage('workspace.projectOverview.toolbar.sortByDirection', {
      column: sortColumnText.value,
      direction: workspaceMessage(props.sort.direction === 'asc'
        ? 'workspace.projectOverview.columns.menu.asc'
        : 'workspace.projectOverview.columns.menu.desc'),
    })));
const sortOptions = computed<CustomSelectOption<ProjectSortMenuChoice<ProjectOverviewSortKey>>[]>(() => [
  ...props.sortKeys.map(key => ({ value: key, text: workspaceMessage(projectOverviewColumnMessageKey(key)) })),
  { isSeparator: true },
  { value: 'asc', text: workspaceMessage('workspace.projectOverview.columns.menu.asc'), selected: props.sort.direction === 'asc' },
  { value: 'desc', text: workspaceMessage('workspace.projectOverview.columns.menu.desc'), selected: props.sort.direction === 'desc' },
]);

// 分列菜单：可分列的单选字段，末尾“回到表格”。
const BACK_TO_TABLE = '__table__';
const groupText = computed(() => workspaceMessage('workspace.projectOverview.board.groupByField', { field: props.groupField?.name ?? '' }));
const groupMenuOptions = computed<CustomSelectOption<string>[]>(() => [
  ...props.groupOptions,
  { isSeparator: true },
  { value: BACK_TO_TABLE, text: workspaceMessage('workspace.projectOverview.board.backToTable') },
]);
function chooseGroup(value: string): void {
  if (value === BACK_TO_TABLE) emit('view-kind', 'table');
  else emit('group', value);
}

// 保存弹层贴着“保存筛选”这一组弹出。
const saveAnchorRef = ref<HTMLElement | null>(null);
function emitSave(): void {
  if (saveAnchorRef.value) emit('save', saveAnchorRef.value);
}
</script>
