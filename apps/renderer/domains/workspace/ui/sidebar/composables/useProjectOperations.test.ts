import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useNotificationStore } from '@/app/notification';
import { useWorkspaceProjectsStore } from '../../../store/WorkspaceProjectsStore';
import type { ProjectOperationsOptions } from '../definitions/projectOperations';

/**
 * 新建项目、AI 辅助规划的提示要和实际结果一致：
 * 项目一旦建成，后续步骤失败只说明那一步没完成，不能再报“创建失败”；规划首条消息没发出去时不能提示成功。
 */
const createProject = vi.hoisted(() => vi.fn());
const refreshProjectCatalog = vi.hoisted(() => vi.fn(async () => undefined));
const updateProjectCatalog = vi.hoisted(() => vi.fn(async () => undefined));
const listTemplates = vi.hoisted(() => vi.fn());

vi.mock('@/shared/ipc/projectGateway', () => ({ projectGateway: { create: createProject, listTemplates } }));
vi.mock('../../../features/project-catalog', () => ({
  refreshProjectCatalog,
  updateProjectCatalog,
}));
vi.mock('../../useWorkspaceLocalization', () => ({
  useWorkspaceLocalization: () => ({
    workspaceMessage: (key: string, params?: Record<string, string>) =>
      params?.projectName ? `${key}|${params.projectName}` : key,
  }),
}));

import { useProjectOperations } from './useProjectOperations';

function setup(overrides: Partial<ProjectOperationsOptions> = {}) {
  const store = useWorkspaceProjectsStore();
  store.replaceProjects([
    {
      id: 'existing',
      name: '已有项目',
      description: null,
      icon: null,
      systemRole: null,
      canDelete: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);
  const notifications = useNotificationStore();
  const show = vi.spyOn(notifications, 'show');
  const options: ProjectOperationsOptions = {
    openProjectWorkspace: vi.fn(async () => true),
    startProjectPlanning: vi.fn(async () => true),
    deleteProject: vi.fn(async () => undefined),
    ...overrides,
  };
  return { store, show, options, operations: useProjectOperations(store, notifications, options) };
}

const form = { name: ' 季度复盘 ', description: '', kbIds: [] };

beforeEach(() => {
  setActivePinia(createPinia());
  createProject.mockReset();
  createProject.mockResolvedValue({ success: true, data: { projectId: 'project-new' } });
  refreshProjectCatalog.mockReset();
  refreshProjectCatalog.mockResolvedValue(undefined);
  updateProjectCatalog.mockClear();
  listTemplates.mockReset();
});

describe('项目的本地文件夹', () => {
  it('随创建、AI 辅助创建和保存交给后端；新建时清空等于没选，编辑时没改过就不带', async () => {
    const { store, operations } = setup();
    await operations.handleProjectDialogConfirm({ ...form, localFolder: '/Users/lin/合同' });
    await operations.handleAiCreateProject({ ...form, name: '另一个', localFolder: null });
    expect(createProject.mock.calls.map(([input]) => input.localFolder)).toEqual(['/Users/lin/合同', undefined]);

    for (const localFolder of [undefined, null, '/Users/lin/合同']) {
      const existing = store.projects.find(project => project.id === 'existing');
      if (!existing) throw new Error('Missing project');
      operations.promptEditSpecificProject(existing);
      await operations.handleProjectDialogConfirm({ ...form, localFolder });
    }
    expect(updateProjectCatalog.mock.calls).toEqual([undefined, null, '/Users/lin/合同'].map(localFolder =>
      ['existing', { name: form.name, description: '', localFolder }]));
  });
});

describe('带模板新建项目', () => {
  const template = { pluginId: 'archive-fixture', id: 'library' };

  it('打开新建弹窗前读取启用插件的模板；读取失败按没有模板处理，弹窗照常打开', async () => {
    const entry = { ...template, nameKey: 'library.name', descriptionKey: 'library.description' };
    listTemplates.mockResolvedValueOnce({ success: true, data: [entry] });
    const { operations } = setup();
    await operations.promptAndCreateProject();
    expect(operations.projectTemplates.value).toEqual([entry]);
    expect(operations.showCreateProjectDialog.value).toBe(true);

    listTemplates.mockResolvedValueOnce({ success: false, error: 'registry unavailable' });
    operations.closeProjectDialog();
    await operations.promptAndCreateProject();
    expect(operations.projectTemplates.value).toEqual([]);
    expect(operations.showCreateProjectDialog.value).toBe(true);
  });

  it('普通创建与 AI 辅助创建都把所选模板随创建请求交给后端', async () => {
    createProject.mockResolvedValue({ success: true, data: { projectId: 'project-new', initialization: { status: 'completed' } } });
    const { show, operations } = setup();

    await operations.handleProjectDialogConfirm({ ...form, template });
    await operations.handleAiCreateProject({ ...form, name: '另一个', template });

    expect(createProject.mock.calls).toEqual([
      [{ name: '季度复盘', description: undefined, template }],
      [{ name: '另一个', description: undefined, template }],
    ]);
    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdWithAiPlanning|另一个', 'success'],
    ]);
  });

  it('模板初始化失败或模板已停用：项目照常打开，提示换成说明模板没建好的警告', async () => {
    createProject
      .mockResolvedValueOnce({ success: true, data: { projectId: 'p1', initialization: { status: 'failed', reason: 'Index creation failed' } } })
      .mockResolvedValueOnce({ success: true, data: { projectId: 'p2', initialization: { status: 'unavailable' } } });
    const { show, options, operations } = setup();

    await operations.handleProjectDialogConfirm({ ...form, template });
    await operations.handleAiCreateProject({ ...form, name: '另一个', template });

    expect(options.openProjectWorkspace).toHaveBeenCalledWith('p1');
    expect(options.startProjectPlanning).toHaveBeenCalledWith({ id: 'p2', name: '另一个', description: '' });
    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdButTemplateFailed|季度复盘', 'warning'],
      ['workspace.project.operation.createdButTemplateUnavailable|另一个', 'warning'],
      ['workspace.project.operation.createdWithAiPlanning|另一个', 'success'],
    ]);
  });
});

describe('新建项目的提示', () => {
  it('项目建成后打开失败：提示“已创建但没能打开”，不报创建失败', async () => {
    const { show, operations } = setup({
      openProjectWorkspace: vi.fn(async () => {
        throw new Error('navigation failed');
      }),
    });

    await operations.handleProjectDialogConfirm(form);

    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdButOpenFailed|季度复盘', 'error'],
    ]);
  });

  it('后端拒绝创建时仍按失败提示，不进入后续步骤', async () => {
    createProject.mockResolvedValue({ success: false, error: 'rejected' });
    const { show, options, operations } = setup();

    await operations.handleProjectDialogConfirm(form);

    expect(show).toHaveBeenCalledOnce();
    expect(useNotificationStore().visible).toMatchObject([{ message: 'workspace.project.operation.createFailed', persistent: true }]);
    expect(options.openProjectWorkspace).not.toHaveBeenCalled();
    createProject.mockResolvedValueOnce({ success: true, data: { projectId: 'project-new' } });
    await operations.handleProjectDialogConfirm(form);
    expect(useNotificationStore().visible).toEqual([]);
  });
});

describe('AI 辅助规划的提示', () => {
  it('规划首条消息没发出去：提示“已创建但规划没有开始”，不提示成功', async () => {
    const { show, operations } = setup({ startProjectPlanning: vi.fn(async () => false) });

    await operations.handleAiCreateProject(form);

    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdButPlanningNotStarted|季度复盘', 'warning'],
    ]);
  });

  it('规划启动抛错时同样说明项目已创建，不报创建失败', async () => {
    const { show, operations } = setup({
      startProjectPlanning: vi.fn(async () => {
        throw new Error('agent choice unavailable');
      }),
    });

    await operations.handleAiCreateProject(form);

    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdButPlanningNotStarted|季度复盘', 'warning'],
    ]);
  });

  it('规划真正开始才提示成功，并用去掉空白的项目名', async () => {
    const { show, options, operations } = setup();

    await operations.handleAiCreateProject(form);

    expect(options.startProjectPlanning).toHaveBeenCalledWith({
      id: 'project-new',
      name: '季度复盘',
      description: '',
    });
    expect(show.mock.calls).toEqual([
      ['workspace.project.operation.createdWithAiPlanning|季度复盘', 'success'],
    ]);
  });

  it('已有项目的 AI 初始化没开始时提示失败，不提示成功', async () => {
    const { store, show, operations } = setup({ startProjectPlanning: vi.fn(async () => false) });
    store.markActiveProject('existing');

    await operations.initializeExistingProjectWithAi();

    expect(show.mock.calls).toEqual([['workspace.project.operation.aiInitFailed', 'error']]);
  });
});
