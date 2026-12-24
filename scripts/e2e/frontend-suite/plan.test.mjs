import { expect, it } from 'vitest';
import { planSuite } from './functions/plan.mjs';
import { checkScenarioMappings, selectChangedQuick } from './functions/quickChanges.mjs';
import { quick } from './definitions/scenarios.mjs';

it('完整清单包含快速场景和所有业务验收脚本，断点不会共用同一证据目录', () => {
  const full = planSuite({ suite: 'full' });
  expect(new Set(full.map(item => item.id)).size).toBe(full.length);
  const keys = full.flatMap(item => item.screens?.map(screen => screen.key) ?? []);
  expect(new Set(keys).size).toBe(keys.length);
  expect(full).toEqual(expect.arrayContaining(planSuite({ suite: 'quick' })));
});

it('插件筛选保留跨插件场景，单插件分支只跑所选版本，筛空不算通过', () => {
  const slides = planSuite({ suite: 'full', plugin: 'slides' });
  expect(slides.some(item => item.id === 'document-projection')).toBe(true);
  expect(slides.filter(item => item.file.endsWith('/version-transition.acceptance.mjs')).map(item => item.args))
    .toEqual([['slides']]);
  expect(() => planSuite({ suite: 'quick', plugin: 'missing' })).toThrow('没有匹配场景');
  expect(() => planSuite({ suite: 'quick', case: ['knowledge-cleanup-crash'] })).toThrow('没有匹配场景');
  expect(planSuite({ suite: 'full', case: ['canvas-lifecycle', 'slides-read-disable'] }).map(item => item.id).sort())
    .toEqual(['canvas-lifecycle', 'slides-read-disable']);
  expect(() => planSuite({ suite: 'full', case: ['canvas-lifecycle', 'canvas-lifecyle'] })).toThrow('canvas-lifecyle');
});

const changedIds = (...files) => selectChangedQuick(files).selected.map(item => item.id);

it('插件目录按场景归属选择，多插件取并集且跨插件场景只跑一次', () => {
  expect(changedIds('packages/plugins/canvas/src/card.ts', 'apps/renderer/README.md')).toEqual(['canvas-images']);
  expect(changedIds('packages/plugins/base/plugin.json')).toEqual(['base-sidebar']);
  expect(changedIds('packages/plugins/knowledge/src/index.ts')).toEqual(['overview', 'knowledge-desktop']);
  const skill = 'packages/plugins/slides/resources/skills/slides/SKILL.md';
  expect(changedIds(skill)).toEqual(['overview', 'benchmark']);
  expect(changedIds(skill, 'packages/plugins/knowledge/src/index.ts', skill))
    .toEqual(['overview', 'benchmark', 'knowledge-desktop']);
  expect(selectChangedQuick(['packages/plugins/decision/src/index.ts'])).toMatchObject({
    selected: [], reason: expect.stringContaining('decision'),
  });
});

it.each([
  'apps/renderer/app/start.ts', 'packages/renderer-ui/src/button.vue', 'packages/plugin-host-contract/index.ts',
  'scripts/development/features/desktop-probe/bin/probe.mjs', 'scripts/e2e/frontend-suite/run.mjs',
])('共用改动 %s 触发全部快速场景，包括只属于核心界面的场景', file => {
  expect(selectChangedQuick(['packages/plugins/canvas/src/card.ts', file]).selected).toEqual(quick);
});

it('纯文档、空差异和无关改动不跑，直接修改验收脚本只选该脚本的快速场景', () => {
  expect(changedIds('packages/plugins/base/README.md', 'apps/renderer/docs/demo.png',
    'scripts/development/features/desktop-probe/README.md', 'docs/development/build-and-test.md')).toEqual([]);
  expect(changedIds()).toEqual([]);
  expect(changedIds('src/domains/commands/index.ts', 'packages/renderer-ui-next/src/index.ts')).toEqual([]);
  expect(changedIds('scripts/e2e/project-conversations/desktop.acceptance.mjs')).toEqual(['project-conversations']);
});

it('新插件、新场景和新增验收脚本漏登记会明确指出缺项', () => {
  expect(() => checkScenarioMappings(['new-plugin'], [], [])).toThrow('new-plugin');
  expect(() => checkScenarioMappings([], [], [{ id: 'new-case', plugins: [] }])).toThrow('new-case');
  expect(() => checkScenarioMappings([], [], [{ id: 'no-owner' }])).toThrow('no-owner');
  expect(() => checkScenarioMappings([], [], [{ id: 'typo', plugins: ['unknown'] }])).toThrow('unknown');
  expect(() => checkScenarioMappings([], ['scripts/e2e/new.acceptance.mjs'], [])).toThrow('new.acceptance.mjs');
});

it('按改动触发不能缩小覆盖范围、改跑完整套件或写入基线', () => {
  for (const extra of [{ plugin: 'canvas' }, { case: ['benchmark'] }, { suite: 'full' }, { 'update-baseline': true }]) {
    expect(() => planSuite({ suite: 'quick', changed: true, ...extra })).toThrow('--changed');
  }
});

it('更新说明不能单独开启基线写入，也不能用于按改动运行', () => {
  const options = { suite: 'quick', reason: '已验收的插图调整' };
  expect(() => planSuite(options)).toThrow('--update-baseline');
  expect(() => planSuite({ ...options, changed: true, 'update-baseline': true })).toThrow('--changed');
});
