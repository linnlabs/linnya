import { parseArgs } from 'node:util';
import { planSuite } from './functions/plan.mjs';
import { runSuite } from './orchestration/runSuite.mjs';

const { values } = parseArgs({ options: {
  suite: { type: 'string', default: 'quick' }, plugin: { type: 'string' }, case: { type: 'string', multiple: true },
  list: { type: 'boolean' }, changed: { type: 'boolean' }, windows: { type: 'boolean' }, 'legacy-data': { type: 'string' },
  'baseline-dir': { type: 'string' }, 'update-baseline': { type: 'boolean' }, reason: { type: 'string' },
} });
const plan = planSuite(values);
if (values.list) {
  for (const item of plan) {
    console.log([item.id, item.plugins.join(',') || 'core', item.file, ...item.args,
      ...(item.screens ?? []).map(screen => `[截图 ${screen.key}]`),
      item.external ? `[未运行] ${item.external}` : ''].join(' ').trim());
  }
  console.log(`${values.suite} 共 ${plan.length} 项，当前缺少条件 ${plan.filter(item => item.external).length} 项`);
} else if (plan.length) {
  process.exitCode = await runSuite(plan, values);
}
