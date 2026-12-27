// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { activateRendererPlugin, clearRendererPluginRegistryForTest, deactivateRendererPlugin, registerRendererPlugin, unregisterRendererPluginContribution } from '@/app/plugins/registry';
import { useProjectOverviewSelection } from '@/domains/workspace/features/project-overview/orchestration/useProjectOverviewSelection';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import { useWorkbenchStore } from '@/domains/workbench';
import ProjectTasksUnavailable from './ProjectTasksUnavailable.vue';
import { useProjectTaskPluginTab } from './orchestration/useProjectTaskPluginTab';
import { useProjectExtensionTabs } from './orchestration/useProjectExtensionTabs';
import ProjectExtensionPage from './ProjectExtensionPage.vue';

const navigation = vi.hoisted(() => ({ openPluginStore: vi.fn() }));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({ getWorkspaceNavigationPort: () => navigation }));

let app: App | undefined;
afterEach(() => { app?.unmount(); clearRendererPluginRegistryForTest(); });

it('启停、切换项目与写回数量时保留正确的页，页面异常只重试该插件', async () => {
  const meta = { id: 'sample-directory', name: 'Sample', version: '1', description: '', developer: 'Fixture', builtin: false };
  const project = ref('alpha');
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useEnabledPluginsStore();
  store.hasLoaded = true;
  store.states = [{ meta, state: 'enabled' }];
  let update = () => {};
  let count = 0;
  const unsubscribe = vi.fn();
  let attempts = 0;
  const contribution = { meta, projectOverviewPage: {
    id: 'files', title: { key: 'sample.directory', fallback: 'Directory' },
    count: { async read() { if (!count) throw Error('offline'); return count; },
      subscribe(_project: string, refresh: () => void) { update = refresh; return unsubscribe; } },
    async load() {
      attempts++;
      if (attempts === 1) throw Error('offline import');
      return defineComponent({ props: ['projectId'], setup(props) { return () => {
        if (attempts === 2) throw Error('render failed');
        return h('main', String(props.projectId));
      }; } });
    },
  } };
  registerRendererPlugin(contribution);
  await activateRendererPlugin(meta.id);
  const target = document.createElement('section');
  app = createApp(defineComponent({ setup() {
    const { extensionTabs, pages } = useProjectExtensionTabs(project);
    const { page, setPage } = useProjectOverviewSelection(project, extensionTabs);
    return () => h('div', [
      ...extensionTabs.value.map(tab => h('button', { onClick: () => setPage(tab.id) }, `${tab.label} ${tab.count ?? ''}`)),
      ...pages.value.filter(entry => entry.id === page.value).map(entry => h(ProjectExtensionPage, { key: project.value, projectId: project.value, entry })),
      h('output', page.value),
    ]);
  } }));
  app.use(pinia); app.mount(target);
  expect(target.textContent).toContain('Directory files');
  count = 7; update();
  await vi.waitFor(() => expect(target.textContent).toContain('Directory 7'));
  target.querySelector('button')?.click();
  for (const message of ['offline import', 'render failed']) {
    await vi.waitFor(() => expect(target.querySelector('[role=alert]')?.textContent).toContain(message));
    target.querySelector<HTMLButtonElement>('[role=alert] button')?.click();
  }
  await vi.waitFor(() => expect(target.querySelector('main')?.textContent).toBe('alpha'));
  project.value = 'beta'; await nextTick();
  expect(target.querySelector('output')?.textContent).toBe('files');
  project.value = 'alpha'; await nextTick();
  await vi.waitFor(() => expect(target.querySelector('main')?.textContent).toBe('alpha'));
  await deactivateRendererPlugin(meta.id);
  unregisterRendererPluginContribution(meta.id, contribution);
  await nextTick();
  expect(unsubscribe).toHaveBeenCalled();
  expect(target.querySelector('button')).toBeNull();
  expect(target.textContent).toBe('files');
});

it('任务插件用不了时，有任务表的项目保留项目管理页签并说明需要哪个插件，恢复后让位', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useWorkbenchStore();
  const off = workbenchScenarios.tasksOff(Date.UTC(2026, 11, 21));
  const withTasks = off.projects.find(entry => entry.tasks.state === 'plugin_off')!.project_id;
  const without = off.projects.find(entry => entry.tasks.state === 'no_table')!.project_id;
  store.applySummary(off);
  const project = ref(withTasks);
  const target = document.createElement('section');
  app = createApp(defineComponent({ setup() {
    const { inactiveTasks, taskPluginTabs } = useProjectTaskPluginTab(project);
    return () => h('div', [
      h('nav', taskPluginTabs.value.map(tab => tab.label)),
      inactiveTasks.value ? h(ProjectTasksUnavailable, { tasks: inactiveTasks.value }) : null,
    ]);
  } }));
  app.use(pinia); app.mount(target);
  expect(target.querySelector('nav')?.textContent).toBe('项目管理');
  expect(target.textContent).toContain('项目管理需要启用多维表格插件');
  target.querySelector('button')?.click();
  expect(navigation.openPluginStore).toHaveBeenCalledOnce();

  store.applySummary({ ...off, projects: off.projects.map(entry => entry.tasks.state === 'plugin_off'
    ? { ...entry, tasks: { ...entry.tasks, installed: false } } : entry) });
  await nextTick();
  expect(target.textContent).toContain('项目管理需要安装多维表格插件');

  project.value = without; await nextTick();
  expect(target.textContent).toBe('');
});
