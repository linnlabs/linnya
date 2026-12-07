import { createTemplateProjects, type RegisteredProjectTemplate } from './orchestration/createTemplateProjects.ts';

/** 夹具保存普通项目；插件的启停和初始化由调用方驱动。 */
export function createProjectTemplateTestRuntime(entries: readonly RegisteredProjectTemplate[]) {
  const names = new Map<string, string>();
  const disabled = new Set<string>();
  const port = createTemplateProjects(input => {
    const id = `project-${names.size + 1}`;
    names.set(id, input.name);
    return id;
  }, () => entries.filter(entry => !disabled.has(entry.pluginId)));
  return { ...port, readName: (id: string) => names.get(id), setEnabled(pluginId: string, enabled: boolean) {
    if (enabled) disabled.delete(pluginId); else disabled.add(pluginId);
  } };
}
