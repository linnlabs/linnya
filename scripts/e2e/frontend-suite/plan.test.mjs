import { globSync } from 'node:fs';
import { expect, it } from 'vitest';
import { planSuite } from './functions/plan.mjs';

it('完整清单包含快速场景和所有业务验收脚本，断点不会共用同一证据目录', () => {
  const full = planSuite({ suite: 'full' });
  const files = new Set(full.map(item => item.file));
  expect(new Set(full.map(item => item.id)).size).toBe(full.length);
  const keys = full.flatMap(item => item.screens?.map(screen => screen.key) ?? []);
  expect(new Set(keys).size).toBe(keys.length);
  expect(full).toEqual(expect.arrayContaining(planSuite({ suite: 'quick' })));
  const missing = globSync('scripts/e2e/**/*.acceptance.{mjs,ts}').filter(file => !files.has(file.replaceAll('\\', '/')));
  expect(missing).toEqual([]);
});

it('插件筛选保留跨插件场景，单插件分支只跑所选版本，筛空不算通过', () => {
  const slides = planSuite({ suite: 'full', plugin: 'slides' });
  expect(slides.some(item => item.id === 'document-projection')).toBe(true);
  expect(slides.filter(item => item.file.endsWith('/version-transition.acceptance.mjs')).map(item => item.args))
    .toEqual([['slides']]);
  expect(() => planSuite({ suite: 'quick', plugin: 'missing' })).toThrow('没有匹配场景');
  expect(() => planSuite({ suite: 'quick', case: 'knowledge-cleanup-crash' })).toThrow('没有匹配场景');
});
