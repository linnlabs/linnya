import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createProbeClient } from '../orchestration/probeClient.mjs';

const pilotSeeds = [
  { size: 's4', pilot: 'sidebar', count: 240 },
  { size: 's2', pilot: 'settings', count: 3 },
  { size: 's2', pilot: 'overview', count: 3 },
];
const cases = [];
const manifests = new Map();
for (const { size, pilot, count } of pilotSeeds) {
  const seedName = `l0-smoke-${size}-${process.pid}`;
  if (!manifests.has(size)) {
    const seed = await createProbeClient({ name: seedName }).run('seed', size);
    assert.equal(seed.seed.projectCount, count);
    manifests.set(size, seed.manifest);
  }
  // 设置的多步输入和批量项目的逐状态截图都计入预算，验收必须走完整个队列。
  const run = await createProbeClient({ name: `l0-smoke-${pilot}-${process.pid}` }).run(
    'explore', pilot, '--from', seedName, '--max-actions', '1000', '--max-seconds', '720');
  console.log(JSON.stringify({ pilot, ledger: run.artifacts[0].path, actions: run.actions, findings: run.findings }));
  const report = JSON.parse(readFileSync(run.artifacts[0].path, 'utf8'));
  assert.ok(run.ok, JSON.stringify(run.failure));
  assert.equal(run.budgetExhausted, false, JSON.stringify(report.limits));
  assert.equal(report.clone.sourceDatabaseUnchanged, true);
  assert.ok(report.frontier.attempts.some(attempt => attempt.depth > 0 && attempt.after));
  assert.ok(report.limits.actions <= report.limits.maxActions);
  assert.ok(report.execution.branches.every(fork => fork.discarded && !fork.cleanup.remaining.length));
  assert.ok(report.rows.filter(row => row.excluded).every(row => !row.operated && row.detail));
  assert.equal(report.totals.operated, report.rows.filter(row => row.file && row.operated).length);
  for (const attempt of report.frontier.attempts.filter(entry => entry.destructive && entry.after)) {
    const following = report.actions.slice(attempt.actionIndex + 1).filter(action => action.branch === attempt.branch);
    assert.ok(following.every(action => action.restoration === 'disposable-confirm'));
  }
  assert.deepEqual(report.execution.cleanup.remaining, []);
  assert.ok(report.execution.memory.samples.length > 0);
  assert.ok(report.execution.memory.peakInstanceRssKiB >= report.execution.memory.peakDesktopRssKiB);
  const index = run.artifacts.find(item => item.path.endsWith('.md'));
  const links = readFileSync(index.path, 'utf8');
  const ids = new Set(report.screenshots.map(item => item.id));
  assert.equal(ids.size, report.screenshots.length);
  assert.equal(ids.size, run.artifacts.filter(item => item.path.endsWith('.png')).length);
  for (const image of report.screenshots) {
    const png = readFileSync(join(dirname(index.path), image.file));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1400, 900]);
    assert.ok(links.includes(`](${image.file})`));
  }
  for (const { label } of report.checkpoints) {
    assert.ok(report.screenshots.some(item => item.checkpoints.includes(label)), label);
  }
  for (const action of report.actions.filter(item => item.events)) assert.ok(ids.has(action.screenshot), action.label);
  assert.ok(report.comparisons.some(rule => rule.rule === 'undo-restoration' && rule.outcome === 'pass'));
  if (pilot === 'sidebar') {
    assert.ok(report.comparisons.some(rule => rule.label === '空白改名取消或反馈' && rule.outcome === 'pass'));
    assert.ok(report.actions.some(action => action.label === '确认删除合成文档' &&
      action.rules.some(rule => rule.rule === 'business-assertion' && rule.outcome === 'pass')));
    assert.ok(report.rows.some(row => row.id === 'menu:workspace-node:rename' && row.seen));
  } else if (pilot === 'settings') {
    assert.ok(report.comparisons.some(rule => rule.rule === 'round-trip' && rule.outcome === 'pass'));
    assert.ok(report.comparisons.some(rule => rule.label === '保存后重新加载仍能找到供应商' && rule.outcome === 'pass'));
  } else {
    const entry = report.actions.find(action => action.label === '进入项目概览');
    const geometry = entry.rules.find(rule => rule.rule === 'geometry');
    assert.ok(!geometry.issues.some(issue => issue.type === 'horizontal-overflow'), JSON.stringify(geometry));
    assert.ok(report.comparisons.some(rule => rule.label === '删除当前保存筛选后没有新保存按钮且恢复未筛选文件' && rule.outcome === 'pass'));
  }
  cases.push({ pilot, ledger: run.artifacts[0].path, counts: run.counts });
}
console.log(JSON.stringify({ ok: true, cases }));
