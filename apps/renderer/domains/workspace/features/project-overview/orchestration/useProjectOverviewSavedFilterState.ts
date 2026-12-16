import type { NotificationStore } from '@/app/notification';
import { computed, ref, watch, type Ref } from 'vue';
import type { ProjectSavedFilter } from '@app/schemas';
import type { ProjectOverviewFilters, ProjectOverviewSort, ProjectOverviewView } from '../definitions/projectOverview';
import {
  ALL_FILES_FILTER_ID,
  allFilesView,
  fileViewFromSavedFilter,
  findSameConditions,
  isSavedFilterChanged,
  savedFilterDefinitionFrom,
  type ProjectOverviewFileView,
} from '../functions/projectSavedFilters';
import { useProjectSavedFilters } from './useProjectSavedFilters';

export interface ProjectSaveDialog {
  readonly mode: 'create' | 'rename';
  readonly anchor: HTMLElement;
  readonly initialName: string;
  /** 新建时条件与已有的一项相同。 */
  readonly duplicate: ProjectSavedFilter | null;
  /** 重命名的那一项。 */
  readonly targetId: string | null;
}

/**
 * 文件页“正在看哪一项保存的筛选”与它是否被改动。
 * 选中一项就把它的条件、排序和布局套到界面上；与所选那项不同时出现“保存筛选”（全部文件）或“已改动”。
 */
export function useProjectOverviewSavedFilterState(input: {
  readonly projectId: Readonly<Ref<string | null>>;
  readonly filters: Ref<ProjectOverviewFilters>;
  readonly sort: Ref<ProjectOverviewSort>;
  readonly view: Ref<ProjectOverviewView>;
  readonly notifications: Pick<NotificationStore, 'show' | 'hide'>;
  readonly saveFailedMessage: () => string;
}) {
  const savedFilters = useProjectSavedFilters(input.projectId);
  const activeFilterId = ref<string>(ALL_FILES_FILTER_ID);
  const saveDialog = ref<ProjectSaveDialog | null>(null);

  const current = computed(() => savedFilterDefinitionFrom({
    filters: input.filters.value, sort: input.sort.value, view: input.view.value,
  }));
  const activeFilter = computed(() => (
    activeFilterId.value === ALL_FILES_FILTER_ID ? null : savedFilters.find(activeFilterId.value)
  ));
  const baseline = computed(() => (
    activeFilter.value?.definition ?? savedFilterDefinitionFrom(allFilesView(''))
  ));
  /** none：与所选一致；new：全部文件上加了条件；changed：保存的筛选被改了。 */
  const saveState = computed<'none' | 'new' | 'changed'>(() => {
    if (!isSavedFilterChanged(current.value, baseline.value)) return 'none';
    return activeFilter.value === null ? 'new' : 'changed';
  });

  function apply(state: ProjectOverviewFileView): void {
    input.filters.value = state.filters;
    input.sort.value = state.sort;
    input.view.value = state.view;
  }

  function select(id: string): void {
    saveDialog.value = null;
    const query = input.filters.value.query;
    if (id === ALL_FILES_FILTER_ID) {
      activeFilterId.value = ALL_FILES_FILTER_ID;
      apply(allFilesView(query));
      return;
    }
    const filter = savedFilters.find(id);
    if (!filter) return;
    activeFilterId.value = id;
    apply(fileViewFromSavedFilter(filter.definition, query));
    savedFilters.markOpened(id);
  }

  // 正在看的那项被删掉（在这里删，或 Agent 经 CLI 删）时回到全部文件的原样：没有条件、默认排序、表格，
  // 只保留搜索词。不能只切选中项而留着被删筛选的条件，否则全部文件上立刻冒出“保存筛选”，
  // 像是删掉一个又多出一个。
  watch(() => savedFilters.filters.value, list => {
    if (activeFilterId.value !== ALL_FILES_FILTER_ID && !list.some(filter => filter.id === activeFilterId.value)) {
      select(ALL_FILES_FILTER_ID);
    }
  });
  watch(input.projectId, () => {
    activeFilterId.value = ALL_FILES_FILTER_ID;
    saveDialog.value = null;
  });

  function startSave(anchor: HTMLElement, initialName: string): void {
    saveDialog.value = {
      mode: 'create', anchor, initialName, targetId: null,
      duplicate: findSameConditions(savedFilters.filters.value, current.value),
    };
  }

  function startRename(id: string, anchor: HTMLElement): void {
    const filter = savedFilters.find(id);
    if (filter) saveDialog.value = { mode: 'rename', anchor, initialName: filter.name, duplicate: null, targetId: id };
  }

  async function guarded(run: () => Promise<void>, recoveryKey?: string): Promise<void> {
    try {
      await run();
      if (recoveryKey) input.notifications.hide(recoveryKey);
    } catch (error: unknown) {
      console.error('[ProjectOverview] 保存的筛选写入失败:', error);
      input.notifications.show(input.saveFailedMessage(), 'error', { recoveryKey });
    }
  }

  async function submitSaveDialog(name: string): Promise<void> {
    const dialog = saveDialog.value;
    if (!dialog) return;
    saveDialog.value = null;
    // 同一筛选的名称和筛选条件可分别写入，一项成功不能说明另一项也已保存。
    const recoveryKey = dialog.mode === 'rename'
      ? `filter.rename:${dialog.targetId}`
      : `filter.create:${input.projectId.value}`;
    await guarded(async () => {
      if (dialog.mode === 'rename' && dialog.targetId) {
        await savedFilters.update(dialog.targetId, { name });
        return;
      }
      const id = await savedFilters.create(name, current.value);
      if (id) activeFilterId.value = id;
    }, recoveryKey);
  }

  function openDuplicate(): void {
    const duplicate = saveDialog.value?.duplicate;
    saveDialog.value = null;
    if (duplicate) select(duplicate.id);
  }

  async function saveChanges(): Promise<void> {
    const id = activeFilter.value?.id;
    if (id) await guarded(() => savedFilters.update(id, { definition: current.value }), `filter.update:${id}`);
  }

  async function remove(id: string): Promise<void> {
    await guarded(() => savedFilters.remove(id));
  }

  /** 标签或字段改动后重读；正在看的那项若被改写，按新定义重新套用，不显示成“已改动”。 */
  async function reloadAfterSchemaChange(): Promise<void> {
    const before = activeFilter.value?.definition ?? null;
    await savedFilters.reload();
    const after = activeFilter.value;
    if (after && before && JSON.stringify(after.definition) !== JSON.stringify(before)) {
      apply(fileViewFromSavedFilter(after.definition, input.filters.value.query));
    }
  }

  async function pin(id: string): Promise<void> {
    await guarded(() => savedFilters.update(id, { pinned: true }));
  }

  return {
    savedFilters,
    activeFilterId,
    saveState,
    saveDialog,
    select,
    startSave,
    startRename,
    submitSaveDialog,
    openDuplicate,
    saveChanges,
    remove,
    pin,
    reloadAfterSchemaChange,
  };
}
