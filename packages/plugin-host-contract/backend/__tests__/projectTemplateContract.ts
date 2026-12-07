import { expect, it } from 'vitest';
import type { ProjectTemplateContribution } from '../pluginContribution';
import type { ProjectCreationRequest, ProjectCreationResult } from '@app/schemas';

interface Fixture {
  list(): Promise<readonly unknown[]> | readonly unknown[];
  create(input: ProjectCreationRequest): Promise<ProjectCreationResult>;
  readName(projectId: string): string | undefined;
  setEnabled(pluginId: string, enabled: boolean): void;
}
export function defineProjectTemplateContract(name: string, arrange: (pluginId: string, templates: ProjectTemplateContribution[]) => Fixture) {
  it(`${name} · 模板随启停可见，只初始化所选模板，失败后仍可打开新项目`, async () => {
    const pluginId = 'archive-fixture';
    const calls: string[][] = [];
    const defs = ['library', 'blank-index'].map(id => ({ id, nameKey: `${id}.name`, descriptionKey: `${id}.description`, icon: '📁',
      async initialize(projectId: string, templateId: string) {
        calls.push([projectId, templateId]);
        if (templateId === 'blank-index') throw Error('Index creation failed');
      } }));
    const port = arrange(pluginId, defs);
    expect(await port.list()).toEqual(defs.map(({ id, nameKey, descriptionKey, icon }) => ({ pluginId, id, nameKey, descriptionKey, icon })));
    const empty = await port.create({ name: 'Empty' });
    expect(empty).toEqual({ projectId: empty.projectId });
    const library = await port.create({ name: 'Library', template: { pluginId, id: 'library' } });
    expect(library.initialization).toEqual({ status: 'completed' });
    const partial = await port.create({ name: 'Partial', template: { pluginId, id: 'blank-index' } });
    expect(partial.initialization).toEqual({ status: 'failed', reason: 'Index creation failed' });
    expect(port.readName(partial.projectId)).toBe('Partial');
    port.setEnabled(pluginId, false);
    expect(await port.list()).toEqual([]);
    const stale = await port.create({ name: 'Withdrawn', template: { pluginId, id: 'library' } });
    expect(stale.initialization).toEqual({ status: 'unavailable' });
    expect(port.readName(stale.projectId)).toBe('Withdrawn');
    expect(calls).toEqual([[library.projectId, 'library'], [partial.projectId, 'blank-index']]);
  });
}
