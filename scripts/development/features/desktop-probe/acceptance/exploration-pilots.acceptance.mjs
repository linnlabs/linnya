import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProbeClient } from '../orchestration/probeClient.mjs';

const pilotSeeds = [
  { size: 's4', pilot: 'sidebar', count: 240 },
  { size: 's2', pilot: 'settings', count: 3 },
];
const cases = [];
for (const { size, pilot, count } of pilotSeeds) {
  const seedName = `l0-smoke-${size}-${process.pid}`;
  const probe = createProbeClient({ name: seedName });
  const seed = await probe.run('seed', size);
  assert.equal(seed.seed.projectCount, count);
  const run = await createProbeClient({ name: `l0-smoke-${pilot}-${process.pid}` }).run('explore', pilot, '--from', seedName);
  console.log(JSON.stringify(run));
  const report = JSON.parse(readFileSync(run.artifacts[0].path, 'utf8'));
  assert.ok(run.ok, JSON.stringify(run.failure));
  assert.equal(report.clone.sourceDatabaseUnchanged, true);
  assert.deepEqual(report.execution.cleanup.remaining, []);
  assert.ok(run.artifacts.some(file => file.path.endsWith('.png') && file.bytes > 0));
  assert.ok(report.comparisons.some(rule => rule.rule === 'round-trip' && rule.outcome === 'pass'));
  assert.ok(report.comparisons.some(rule => rule.rule === 'undo-restoration' && rule.outcome === 'pass'));
  if (pilot === 'sidebar') {
    assert.ok(report.actions.some(action => action.label === '确认删除合成文档' &&
      action.rules.some(rule => rule.rule === 'business-assertion' && rule.outcome === 'pass')));
    assert.ok(report.rows.some(row => row.id === 'menu:workspace-node:rename' && row.seen));
  } else {
    assert.ok(report.comparisons.some(rule => rule.label === '保存后重新加载仍能找到供应商' && rule.outcome === 'pass'));
  }
  cases.push({ pilot, ledger: run.artifacts[0].path, counts: run.counts });
}
console.log(JSON.stringify({ ok: true, cases }));
