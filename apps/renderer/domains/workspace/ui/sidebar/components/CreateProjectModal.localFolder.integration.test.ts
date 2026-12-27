// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectFormValues } from '../definitions/projectOperations';
import CreateProjectModal from './CreateProjectModal.vue';

/** 项目弹窗的本地文件夹：系统窗口选、Backend 核对；没碰过就不提交，找不到也不挡住改别的信息。 */
vi.mock('@/app/plugins/composables', async () => {
  const { shallowRef } = await import('vue');
  return { useApplicationSurface: () => shallowRef(null) };
});
vi.mock('../../useWorkspaceLocalization', () => ({
  useWorkspaceLocalization: () => ({ workspaceMessage: (key: string) => key }),
}));

const openDirectoryDialog = vi.fn();
const invoke = vi.fn();
let app: App | undefined;

beforeEach(() => {
  openDirectoryDialog.mockReset();
  invoke.mockReset();
  Reflect.set(window, 'electronAPI', { openDirectoryDialog, invoke });
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'electronAPI');
});

async function settle() { for (let turn = 0; turn < 6; turn += 1) { await Promise.resolve(); await nextTick(); } }

async function mount(edit = false): Promise<ProjectFormValues[]> {
  const confirmed: ProjectFormValues[] = [];
  const container = document.createElement('div');
  document.body.append(container);
  app = createApp({ render: () => h(CreateProjectModal, {
    show: true,
    isEditMode: edit,
    initialData: edit ? { id: 'project', name: '合同' } : null,
    templates: [],
    onConfirm: (value: ProjectFormValues) => confirmed.push(value),
  }) });
  app.use(createPinia());
  app.mount(container);
  await settle();
  return confirmed;
}

function row(): HTMLElement {
  const label = Array.from(document.querySelectorAll('.form-label'))
    .find(node => node.textContent?.trim() === 'workspace.project.modal.localFolderLabel');
  if (!label?.parentElement) throw new Error('Missing local folder row');
  return label.parentElement;
}
const buttons = () => Array.from(row().querySelectorAll('button'));
const rowText = () => buttons()[0]?.textContent?.trim();

async function pick(path: string | null) {
  openDirectoryDialog.mockResolvedValueOnce({ success: true, data: { canceled: path === null, filePaths: path === null ? [] : [path] } });
  buttons()[0]?.click();
  await settle();
}
function submit(action: 'create' | 'save') {
  const button = Array.from(document.querySelectorAll('button'))
    .find(node => node.textContent?.trim() === `workspace.project.modal.${action}`);
  button?.click();
}
const folder = (path: string, available = true) => ({ success: true, data: { path, displayPath: path.replace('/Users/me', '~'), available } });

describe('项目弹窗的本地文件夹', () => {
  it('新建时选好的真实路径随表单提交；取消选择不改变，清空后不再使用', async () => {
    const confirmed = await mount();
    expect(rowText()).toBe('workspace.project.modal.localFolderPlaceholder');
    submit('create');

    invoke.mockResolvedValueOnce(folder('/Users/me/合同'));
    await pick('/Users/me/入口');
    expect(invoke).toHaveBeenCalledWith('workspace:check-project-local-folder', { path: '/Users/me/入口' });
    expect(rowText()).toBe('~/合同');
    await pick(null);
    submit('create');

    buttons()[1]?.click();
    await settle();
    expect(rowText()).toBe('workspace.project.modal.localFolderPlaceholder');
    submit('create');
    expect(confirmed.map(form => form.localFolder)).toEqual([undefined, '/Users/me/合同', null]);
  });

  it('编辑时文件夹找不到也能照常保存其他信息；重新选择从原位置开始', async () => {
    invoke.mockResolvedValueOnce(folder('/Users/me/合同', false));
    const confirmed = await mount(true);
    expect(invoke).toHaveBeenCalledWith('workspace:read-project-local-folder', { projectId: 'project' });
    expect(rowText()).toBe('~/合同workspace.project.modal.localFolderMissing');
    submit('save');

    invoke.mockResolvedValueOnce(folder('/Users/me/合同 2026'));
    await pick('/Users/me/合同 2026');
    expect(openDirectoryDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: '/Users/me/合同' }));
    submit('save');
    expect(confirmed.map(form => form.localFolder)).toEqual([undefined, '/Users/me/合同 2026']);
  });

  it('选了不能用的位置：在这一行说明原因，保留原来的选择；再选一次时原因消失', async () => {
    invoke.mockResolvedValueOnce(folder('/Users/me/合同'));
    const confirmed = await mount(true);
    invoke.mockResolvedValueOnce({
      success: false,
      error: 'rejected',
      userMessage: { key: 'workspace.project.operation.localFolderNotAllowed' },
    });
    await pick('/Users/me');
    expect(row().textContent).toContain('workspace.project.operation.localFolderNotAllowed');
    expect(rowText()).toBe('~/合同');
    await pick(null);
    expect(row().textContent).not.toContain('workspace.project.operation.localFolderNotAllowed');
    submit('save');
    expect(confirmed.map(form => form.localFolder)).toEqual([undefined]);
  });

  it('连点两下只打开一个系统窗口；核对完之前清空不算数，完成后照常能清', async () => {
    invoke.mockResolvedValueOnce(folder('/Users/me/旧合同'));
    const confirmed = await mount(true);
    let finishCheck: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve; }));
    openDirectoryDialog.mockResolvedValue({ success: true, data: { canceled: false, filePaths: ['/Users/me/合同'] } });
    buttons()[0]?.click();
    buttons()[0]?.click();
    await settle();
    buttons()[1]?.click();
    finishCheck(folder('/Users/me/合同'));
    await settle();
    expect(openDirectoryDialog).toHaveBeenCalledTimes(1);
    expect(rowText()).toBe('~/合同');
    buttons()[1]?.click();
    await settle();
    submit('save');
    expect(confirmed.map(form => form.localFolder)).toEqual([null]);
  });

  it('读不到登记时留空，不说成“没有文件夹”', async () => {
    invoke.mockRejectedValueOnce(new Error('backend unavailable'));
    await mount(true);
    expect(rowText()).toBe('');
  });
});
