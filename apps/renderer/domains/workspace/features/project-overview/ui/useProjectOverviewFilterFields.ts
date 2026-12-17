import { computed, type Ref } from 'vue';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { AppsIcon } from '@linnya/renderer-ui/icons';
import type { LinnyaLocale } from '@app/localization';
import type { ProjectFieldCondition, ProjectOverviewField, ProjectSavedFilter } from '@app/schemas';
import type { WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';
import {
  EMPTY_PROJECT_OVERVIEW_FILTERS,
  type ProjectOverviewFilters,
  type ProjectOverviewPresentation,
  type ProjectOverviewRow,
} from '../definitions/projectOverview';
import type {
  ProjectFilterPanelFixedCondition,
  ProjectFilterPanelRow,
  ProjectOverviewFilterField,
} from '../definitions/projectOverviewToolbar';
import {
  PROJECT_OVERVIEW_BUILTIN_CONDITION_FIELDS,
  PROJECT_OVERVIEW_FILTER_ALL,
  PROJECT_OVERVIEW_MANAGE_TAGS,
  PROJECT_OVERVIEW_MODIFIED_RANGES,
  PROJECT_OVERVIEW_MULTIPLE_TAGS,
  applyProjectOverviewFilterValue,
  projectOverviewFilterFieldValue,
  projectOverviewLocationKey,
} from '../functions/projectOverviewFilterFields';
import {
  clearProjectOverviewFilterConditions,
  clearProjectOverviewFilterField,
  countProjectOverviewFilterConditions,
  isProjectOverviewFilterFieldSet,
  removeProjectOverviewFieldCondition,
} from '../functions/projectOverviewToolbar';
import { defaultSavedFilterName, fieldConditionText, type FieldConditionLabels } from '../functions/projectSavedFilters';
import { listProjectOverviewLocations, listProjectOverviewTags } from '../functions/projectOverviewRows';

/**
 * 文件页“筛选”弹层的展示与改值：四个固定字段（类型、最近修改、位置、标签）各一行，
 * 字段条件（多由 Agent 建）另成一组只能清除；保存的筛选的摘要和默认名字也用这里的文字。
 * 值的换算规则在 functions/projectOverviewFilterFields，这里只把它们配上当前语言的文字。
 */
export function useProjectOverviewFilterFields(input: {
  readonly filters: Ref<ProjectOverviewFilters>;
  readonly rows: Readonly<Ref<readonly ProjectOverviewRow[]>>;
  readonly fields: Readonly<Ref<readonly ProjectOverviewField[]>>;
  readonly presentation: () => ProjectOverviewPresentation;
  readonly typeLabel: (nodeType: string) => string;
  readonly workspaceMessage: WorkspaceMessageResolver;
  readonly currentLocale: Readonly<Ref<LinnyaLocale>>;
  /** 标签选择框底部的“管理标签…”。 */
  readonly onManageTags: () => void;
}) {
  const { filters, workspaceMessage } = input;
  const ALL = PROJECT_OVERVIEW_FILTER_ALL;

  const typeOptions = computed<CustomSelectOption<string>[]>(() => {
    const presentation = input.presentation();
    const types = [...new Set(input.rows.value.map(row => row.nodeType))]
      .map(nodeType => ({ nodeType, presentation: presentation.documentType(nodeType) }))
      .sort((left, right) => left.presentation.label.localeCompare(right.presentation.label, input.currentLocale.value));
    return [
      { value: ALL, text: workspaceMessage('workspace.projectOverview.filter.typeAll'), iconComponent: AppsIcon },
      { isSeparator: true },
      ...types.map(type => ({
        value: type.nodeType,
        text: type.presentation.label,
        iconComponent: type.presentation.iconComponent,
      })),
    ];
  });
  const typeFilterText = computed(() => (
    filters.value.nodeType === null ? null : input.typeLabel(filters.value.nodeType)
  ));

  const modifiedOptions = computed<CustomSelectOption<string>[]>(() => PROJECT_OVERVIEW_MODIFIED_RANGES.flatMap((range, index) => [
    { value: range.value, text: workspaceMessage(range.key) },
    ...(index === 0 ? [{ isSeparator: true }] : []),
  ]));
  const modifiedFilterText = computed(() => {
    const range = PROJECT_OVERVIEW_MODIFIED_RANGES.find(item => item.value === filters.value.modified);
    return !range || range.value === 'any' ? null : workspaceMessage(range.key);
  });

  const locationPaths = computed(() => listProjectOverviewLocations(input.rows.value));
  const locationOptions = computed<CustomSelectOption<string>[]>(() => [
    { value: ALL, text: workspaceMessage('workspace.projectOverview.filter.locationAll') },
    { value: '', text: workspaceMessage('workspace.projectOverview.location.root') },
    ...(locationPaths.value.length > 0 ? [{ isSeparator: true }] : []),
    ...locationPaths.value.map(path => ({ value: projectOverviewLocationKey(path), text: path.join(' / ') })),
  ]);
  const locationFilterText = computed(() => (
    filters.value.location === null ? null : filters.value.location.join(' / ') || workspaceMessage('workspace.projectOverview.location.root')
  ));

  const projectTags = computed(() => listProjectOverviewTags(input.rows.value));
  const tagFilterText = computed(() => {
    if (filters.value.tags.length === 0) return null;
    // 保存的筛选可能同时要求几个标签（Agent 用 CLI 建的）。
    return filters.value.tags.map(id => projectTags.value.find(tag => tag.id === id)?.name ?? id).join('、');
  });
  const tagOptions = computed<CustomSelectOption<string>[]>(() => projectTags.value.length === 0
    ? [
        // 没有任何标签时当前值仍是无标签筛选，必须提供“不限标签”选项才能显示它而不是占位符。
        { value: ALL, text: workspaceMessage('workspace.projectOverview.filter.tagAll') },
        { isSeparator: true },
        { value: PROJECT_OVERVIEW_MANAGE_TAGS, text: workspaceMessage('workspace.projectOverview.filter.manageTags') },
      ]
    : [
        { value: ALL, text: workspaceMessage('workspace.projectOverview.filter.tagAll') },
        ...(filters.value.tags.length > 1 ? [{ value: PROJECT_OVERVIEW_MULTIPLE_TAGS, text: tagFilterText.value ?? '' }] : []),
        { isSeparator: true },
        ...projectTags.value.map(tag => ({ value: tag.id, text: tag.name })),
        { isSeparator: true },
        { value: PROJECT_OVERVIEW_MANAGE_TAGS, text: workspaceMessage('workspace.projectOverview.filter.manageTags') },
      ]);

  const filterCount = computed(() => countProjectOverviewFilterConditions(filters.value));
  const filterRow = (
    id: ProjectOverviewFilterField,
    label: string,
    options: CustomSelectOption<string>[],
    actionValues?: readonly string[],
  ): ProjectFilterPanelRow<ProjectOverviewFilterField> => ({
    id,
    label,
    value: projectOverviewFilterFieldValue(filters.value, id),
    options,
    set: isProjectOverviewFilterFieldSet(filters.value, id),
    actionValues,
  });
  const filterRows = computed<ProjectFilterPanelRow<ProjectOverviewFilterField>[]>(() => [
    filterRow('nodeType', workspaceMessage('workspace.projectOverview.filter.type'), typeOptions.value),
    filterRow('modified', workspaceMessage('workspace.projectOverview.filter.modified'), modifiedOptions.value),
    filterRow('location', workspaceMessage('workspace.projectOverview.filter.location'), locationOptions.value),
    // “管理标签…”打开标签管理弹窗，弹层要先关掉，见 ProjectFilterPanelRow.actionValues。
    filterRow('tags', workspaceMessage('workspace.projectOverview.filter.tag'), tagOptions.value, [PROJECT_OVERVIEW_MANAGE_TAGS]),
  ]);

  const conditionLabels = computed<FieldConditionLabels>(() => ({
    fieldName: id => input.fields.value.find(field => field.id === id)?.name ?? null,
    builtinName: field => {
      const key = PROJECT_OVERVIEW_BUILTIN_CONDITION_FIELDS.get(field);
      return key ? workspaceMessage(key) : null;
    },
    unknownField: workspaceMessage('workspace.projectOverview.condition.unknownField'),
    checked: workspaceMessage('workspace.projectOverview.condition.checked'),
    unchecked: workspaceMessage('workspace.projectOverview.condition.unchecked'),
    empty: workspaceMessage('workspace.projectOverview.condition.empty'),
    notEmpty: workspaceMessage('workspace.projectOverview.condition.notEmpty'),
    negated: value => workspaceMessage('workspace.projectOverview.condition.not', { value }),
    contains: value => workspaceMessage('workspace.projectOverview.condition.contains', { value }),
    notContains: value => workspaceMessage('workspace.projectOverview.condition.notContains', { value }),
    join: workspaceMessage('workspace.projectOverview.condition.join'),
    pair: (label, value) => workspaceMessage('workspace.projectOverview.filterValue', { label, value }),
  }));
  function conditionText(condition: ProjectFieldCondition): string {
    return fieldConditionText(condition, input.fields.value, conditionLabels.value);
  }
  const fixedConditions = computed<ProjectFilterPanelFixedCondition[]>(() => filters.value.where.map((condition, index) => ({
    key: `${condition.field}:${condition.op}:${index}`,
    text: conditionText(condition),
  })));

  /** 保存的筛选在“更多”菜单与建议列表里的一行摘要。 */
  function savedFilterSummary(filter: ProjectSavedFilter): string {
    const definition = filter.definition;
    return [
      ...definition.tags.map(id => projectTags.value.find(tag => tag.id === id)?.name ?? null),
      ...definition.where.map(conditionText),
      definition.node_type === null ? null : input.typeLabel(definition.node_type),
    ].filter((part): part is string => part !== null).join(' · ');
  }

  /** 保存当前条件时预填的名字：由当前条件拼出，没有条件时用 fallback。 */
  function defaultSaveName(fallback: string): string {
    return defaultSavedFilterName([
      tagFilterText.value,
      ...filters.value.where.map(conditionText),
      typeFilterText.value,
      modifiedFilterText.value,
      locationFilterText.value,
    ], fallback);
  }

  function setFilterField(field: ProjectOverviewFilterField, value: string): void {
    const next = applyProjectOverviewFilterValue(filters.value, field, value, locationPaths.value);
    if (next === 'manage-tags') input.onManageTags();
    else if (next !== null) filters.value = next;
  }
  function clearFilterField(field: ProjectOverviewFilterField): void {
    filters.value = clearProjectOverviewFilterField(filters.value, field);
  }
  function clearFilterConditions(): void {
    filters.value = clearProjectOverviewFilterConditions(filters.value);
  }
  function removeCondition(index: number): void {
    filters.value = removeProjectOverviewFieldCondition(filters.value, index);
  }
  function clearFilters(): void {
    filters.value = { ...EMPTY_PROJECT_OVERVIEW_FILTERS };
  }

  return {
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
  };
}
