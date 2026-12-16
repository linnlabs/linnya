// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { useNotificationStore } from '@/app/notification';
import { effectScope, ref, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSavedFilter, ProjectSavedFiltersRequest } from '@app/schemas';
import {
  DEFAULT_PROJECT_OVERVIEW_SORT,
  DEFAULT_PROJECT_OVERVIEW_VIEW,
  EMPTY_PROJECT_OVERVIEW_FILTERS,
  type ProjectOverviewFilters,
  type ProjectOverviewSort,
  type ProjectOverviewView,
} from '../definitions/projectOverview';
import { ALL_FILES_FILTER_ID } from '../functions/projectSavedFilters';
import {
  applyProjectSortMenuChoice,
  clearProjectOverviewFilterConditions,
  clearProjectOverviewFilterField,
  removeProjectOverviewFieldCondition,
} from '../functions/projectOverviewToolbar';
import { defaultProjectOverviewSortDirection } from '../functions/projectOverviewPresentation';

const gateway = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../infrastructure/projectOverviewGateway', () => ({ requestProjectSavedFilters: gateway.request }));
import { useProjectOverviewSavedFilterState } from './useProjectOverviewSavedFilterState';

/** 内存里的 Host：按请求维护整份列表，回复与真实接口同形。 */
function fakeHost() {
  let list: ProjectSavedFilter[] = [];
  let next = 0;
  gateway.request.mockImplementation(async (request: ProjectSavedFiltersRequest) => {
    let savedId: string | null = null;
    if (request.action === 'create') {
      next += 1;
      savedId = `f${next}`;
      list = [...list, {
        id: savedId, name: request.name, origin: 'user', pinned: true, conversation_id: null,
        definition: request.definition, created_at: 0, updated_at: 0, last_opened_at: 0,
      }];
    }
    if (request.action === 'delete') list = list.filter(filter => filter.id !== request.id);
    return { filters: list, saved_id: savedId };
  });
}

const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
let scope: EffectScope;
beforeEach(() => { vi.resetAllMocks(); fakeHost(); scope = effectScope(); });
afterEach(() => { scope.stop(); });

function setup() {
  const filters = ref<ProjectOverviewFilters>({ ...EMPTY_PROJECT_OVERVIEW_FILTERS });
  const sort = ref<ProjectOverviewSort>(DEFAULT_PROJECT_OVERVIEW_SORT);
  const view = ref<ProjectOverviewView>(DEFAULT_PROJECT_OVERVIEW_VIEW);
  const notifications = useNotificationStore(createPinia());
  const state = scope.run(() => useProjectOverviewSavedFilterState({
    projectId: ref('p'), filters, sort, view, notifications, saveFailedMessage: () => '保存失败',
  }))!;
  return { filters, sort, view, state, notifications };
}

/** 在全部文件上加条件、换成看板并保存，此时正在看这项新筛选。 */
async function saveRecentWeekBoard(ui: ReturnType<typeof setup>, name: string): Promise<string> {
  ui.filters.value = { ...ui.filters.value, modified: 'week' };
  ui.sort.value = { key: 'name', direction: 'asc' };
  ui.view.value = { kind: 'board', groupBy: 'status' };
  ui.state.startSave(document.createElement('button'), name);
  await ui.state.submitSaveDialog(name);
  await settle();
  return ui.state.activeFilterId.value;
}

it('保存筛选失败保留用户输入和报错，删除失败保留原筛选并给出短提示', async () => {
  const ui = setup();
  await settle();
  const id = await saveRecentWeekBoard(ui, '最近七天');
  ui.filters.value = { ...ui.filters.value, nodeType: 'markdown' };
  gateway.request.mockRejectedValueOnce(new Error('更新失败'));
  await ui.state.saveChanges();
  expect(ui.filters.value.nodeType).toBe('markdown');
  expect(ui.state.saveState.value).toBe('changed');
  expect(ui.notifications.visible).toMatchObject([{ message: '保存失败', persistent: true }]);

  gateway.request.mockRejectedValueOnce(new Error('删除失败'));
  await ui.state.remove(id);
  expect(ui.state.activeFilterId.value).toBe(id);
  expect(ui.notifications.visible).toMatchObject([{ persistent: true }, { persistent: false }]);
  await ui.state.saveChanges();
  expect(ui.notifications.visible).toMatchObject([{ message: '保存失败', persistent: false }]);
});

describe('删除保存的筛选', () => {
  it('删掉正在看的那项后回到全部文件的原样，不出现“保存筛选”', async () => {
    const ui = setup();
    await settle();
    const id = await saveRecentWeekBoard(ui, '最近七天');
    ui.filters.value = { ...ui.filters.value, query: '周报' };
    expect(ui.state.saveState.value).toBe('none');

    await ui.state.remove(id);
    await settle();

    expect(ui.state.activeFilterId.value).toBe(ALL_FILES_FILTER_ID);
    expect(ui.filters.value).toEqual({ ...EMPTY_PROJECT_OVERVIEW_FILTERS, query: '周报' });
    expect(ui.sort.value).toEqual(DEFAULT_PROJECT_OVERVIEW_SORT);
    expect(ui.view.value).toEqual(DEFAULT_PROJECT_OVERVIEW_VIEW);
    expect(ui.state.saveState.value).toBe('none');
  });

  it('删掉别的那项时不动正在看的筛选', async () => {
    const ui = setup();
    await settle();
    const other = await saveRecentWeekBoard(ui, '最近七天');
    ui.state.select(ALL_FILES_FILTER_ID);
    ui.filters.value = { ...ui.filters.value, nodeType: 'markdown' };
    ui.state.startSave(document.createElement('button'), 'Markdown');
    await ui.state.submitSaveDialog('Markdown');
    await settle();
    const active = ui.state.activeFilterId.value;

    await ui.state.remove(other);
    await settle();

    expect(ui.state.activeFilterId.value).toBe(active);
    expect(ui.filters.value.nodeType).toBe('markdown');
    expect(ui.state.saveState.value).toBe('none');
  });
});

describe('筛选弹层的改动与“已改动”', () => {
  it('在保存的筛选上清掉 Agent 的字段条件算改动；改回原样后“已改动”消失', async () => {
    const ui = setup();
    await settle();
    ui.filters.value = { ...ui.filters.value, where: [{ field: 'stage', op: 'eq', value: 'writing' }], modified: 'week' };
    ui.state.startSave(document.createElement('button'), '在写的稿子');
    await ui.state.submitSaveDialog('在写的稿子');
    await settle();
    expect(ui.state.saveState.value).toBe('none');

    const saved = ui.filters.value;
    ui.filters.value = removeProjectOverviewFieldCondition(ui.filters.value, 0);
    expect(ui.state.saveState.value).toBe('changed');
    ui.filters.value = saved;
    expect(ui.state.saveState.value).toBe('none');

    ui.filters.value = clearProjectOverviewFilterField(ui.filters.value, 'modified');
    expect(ui.state.saveState.value).toBe('changed');
    ui.filters.value = saved;

    // 只改搜索不算改动；改排序算，排回默认就不算。
    ui.filters.value = { ...ui.filters.value, query: '凌晨' };
    expect(ui.state.saveState.value).toBe('none');
    ui.sort.value = applyProjectSortMenuChoice(ui.sort.value, 'asc', defaultProjectOverviewSortDirection);
    expect(ui.state.saveState.value).toBe('changed');
    ui.sort.value = applyProjectSortMenuChoice(ui.sort.value, 'desc', defaultProjectOverviewSortDirection);
    expect(ui.state.saveState.value).toBe('none');
  });

  it('全部文件上加了条件出现“保存筛选”，清除全部条件后消失，搜索词留着', async () => {
    const ui = setup();
    await settle();
    ui.filters.value = { ...ui.filters.value, nodeType: 'markdown', tags: ['t'], query: '夜班' };
    expect(ui.state.saveState.value).toBe('new');
    ui.filters.value = clearProjectOverviewFilterConditions(ui.filters.value);
    expect(ui.state.saveState.value).toBe('none');
    expect(ui.filters.value.query).toBe('夜班');
    expect(ui.sort.value).toEqual(DEFAULT_PROJECT_OVERVIEW_SORT);
  });
});
