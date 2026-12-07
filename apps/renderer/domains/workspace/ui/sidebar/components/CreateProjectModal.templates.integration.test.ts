// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectTemplateEntry } from '../../../features/project-templates';
import type { ProjectFormValues } from '../definitions/projectOperations';
import CreateProjectModal from './CreateProjectModal.vue';

/**
 * 新建弹窗的模板行：有启用插件模板才出现，默认空白项目；选中的模板随“创建”和“AI 辅助创建”一起交出去。
 */
vi.mock('@/app/plugins/composables', async () => {
  const { shallowRef } = await import('vue');
  return { useApplicationSurface: () => shallowRef(null) };
});
vi.mock('../../useWorkspaceLocalization', () => ({
  useWorkspaceLocalization: () => ({ workspaceMessage: (key: string) => key }),
}));

const templates: ProjectTemplateEntry[] = [
  { pluginId: 'archive-fixture', id: 'library', nameKey: 'archive.library.name', descriptionKey: 'archive.library.description' },
  { pluginId: 'other-fixture', id: 'library', nameKey: 'other.library.name', descriptionKey: 'other.library.description' },
];

let app: App | undefined;
afterEach(() => { app?.unmount(); app = undefined; document.body.innerHTML = ''; });

async function mount(props: { templates: readonly ProjectTemplateEntry[]; edit?: boolean }) {
  const confirmed: ProjectFormValues[] = [];
  const aiCreated: ProjectFormValues[] = [];
  const container = document.createElement('div');
  document.body.append(container);
  app = createApp({ render: () => h(CreateProjectModal, {
    show: true,
    isEditMode: props.edit ?? false,
    initialData: props.edit ? { id: 'project', name: 'Existing' } : null,
    templates: props.templates,
    onConfirm: (value: ProjectFormValues) => confirmed.push(value),
    onAiCreate: (value: ProjectFormValues) => aiCreated.push(value),
  }) });
  app.use(createPinia());
  app.mount(container);
  await nextTick(); await nextTick();
  return { confirmed, aiCreated };
}

function templateTrigger(): HTMLElement | null {
  const label = Array.from(document.querySelectorAll('.form-label'))
    .find(node => node.textContent?.trim() === 'workspace.project.modal.templateLabel');
  const trigger = label?.parentElement?.querySelector('.select-trigger');
  return trigger instanceof HTMLElement ? trigger : null;
}

function clickButton(text: string) {
  const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent?.trim() === text);
  if (!button) throw new Error(`Missing button ${text}`);
  button.click();
}

describe('新建项目弹窗的模板行', () => {
  it('没有模板贡献或编辑项目时不出现模板行，提交不带模板', async () => {
    const { confirmed } = await mount({ templates: [] });
    expect(templateTrigger()).toBeNull();
    clickButton('workspace.project.modal.create');
    expect(confirmed[0]?.template).toBeUndefined();

    app?.unmount(); app = undefined; document.body.innerHTML = '';
    await mount({ templates, edit: true });
    expect(templateTrigger()).toBeNull();
  });

  it('默认空白项目；选中插件模板后创建与 AI 辅助创建都带上模板标识', async () => {
    const { confirmed, aiCreated } = await mount({ templates });
    const trigger = templateTrigger();
    expect(trigger?.textContent).toContain('workspace.project.modal.blankTemplateName');

    clickButton('workspace.project.modal.create');
    expect(confirmed[0]?.template).toBeUndefined();

    trigger?.click();
    await nextTick(); await nextTick();
    const options = Array.from(document.querySelectorAll<HTMLElement>('.select-option'));
    // 插件文案键未登记时显示原键；同名模板 ID 在不同插件下是两个独立选项。
    expect(options.map(option => option.textContent?.trim())).toEqual([
      expect.stringContaining('workspace.project.modal.blankTemplateName'),
      expect.stringContaining('archive.library.name'),
      expect.stringContaining('other.library.name'),
    ]);
    options[2]?.click();
    await nextTick();

    clickButton('workspace.project.modal.create');
    clickButton('workspace.project.modal.aiCreate');
    expect(confirmed[1]?.template).toEqual({ pluginId: 'other-fixture', id: 'library' });
    expect(aiCreated[0]?.template).toEqual({ pluginId: 'other-fixture', id: 'library' });
  });
});
