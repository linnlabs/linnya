import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { baselineOptions, inspectScreens } from './orchestration/baselines.mjs';
import { reviewScreens } from './orchestration/runSuite.mjs';

it('缺基线不创建，按名称取图，差异超限才出图，尺寸变化单独报告', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'frontend-screens-'));
  try {
    const evidence = createEvidence('suite', { directory });
    const child = createEvidence('case', { directory: join(directory, 'case') });
    const expected = join(directory, 'card.png');
    const actual = join(directory, 'capture.png');
    const png = (file, width, values) => sharp(Buffer.from(values), { raw: { width, height: 1, channels: 3 } }).png().toFile(file);
    await png(actual, 2, [30, 60, 90, 100, 110, 120]);
    child.artifact(actual, 'shot');
    child.artifact(actual, 'screen:card');
    child.finish();
    const check = async maxPixels => (await inspectScreens(
      { screens: [{ key: 'card', maxPixels }] }, child.directory, { directory }, evidence,
    ))[0];
    expect((await check(0)).status).toBe('missing');
    expect(existsSync(expected)).toBe(false);
    await png(expected, 2, [30, 60, 90, 100, 110, 119]);
    const original = readFileSync(expected);
    expect(await check(1)).toMatchObject({ status: 'matched', changedPixels: 1 });
    const result = await check(0);
    expect(result).toMatchObject({ status: 'different', changedPixels: 1 });
    expect(existsSync(result.diff)).toBe(true);
    expect(readFileSync(expected)).toEqual(original);
    await png(expected, 1, [30, 60, 90]);
    expect(await check(1)).toMatchObject({ status: 'size', expectedSize: '1x1', size: '2x1' });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

it.each([
  ['交互确认', []], ['附带说明', ['--reason', '已验收的回答列表调整']],
])('从管道发送确认词不会启动基线更新（%s）', (_, args) => {
  const directory = mkdtempSync(join(tmpdir(), 'frontend-pipe-'));
  try {
    const result = spawnSync(process.execPath, [
      'scripts/e2e/frontend-suite/run.mjs', '--case', 'benchmark', '--baseline-dir', directory, '--update-baseline', ...args,
    ], { input: 'UPDATE\n', encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('管道');
    expect(existsSync(join(directory, 'benchmark-answer.png'))).toBe(false);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

it('非交互审批不能只给空白说明或确认词', () => {
  for (const reason of ['  ', 'UPDATE']) {
    expect(() => baselineOptions({ 'update-baseline': true, reason }, [])).toThrow('已验收改动');
  }
});

it('核图说明随结果保存，失败或跳过阻止整批写入，全过后同时留存新旧图', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'frontend-review-'));
  try {
    const reason = '已验收的卡片插图配色调整';
    // 用独立的空标准输入模拟非交互调用，不依赖运行 Vitest 的终端类型。
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { baselineOptions } from './scripts/e2e/frontend-suite/orchestration/baselines.mjs';
      console.log(JSON.stringify(baselineOptions({
        'update-baseline': true, 'baseline-dir': process.argv[1], reason: process.argv[2],
      }, [{ screens: [{ key: 'card' }] }])));
    `, directory, reason], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    expect(result.status, result.stderr).toBe(0);
    const baseline = JSON.parse(result.stdout);
    const child = createEvidence('case', { directory: join(directory, 'case') });
    const expected = join(directory, 'card.png');
    const actual = join(directory, 'capture.png');
    const png = color => sharp({ create: { width: 1, height: 1, channels: 3, background: color } }).png();
    await png('red').toFile(expected);
    await png('blue').toFile(actual);
    const original = readFileSync(expected);
    child.artifact(actual, 'screen:card');
    child.finish();
    for (const status of ['failed', 'skipped', 'passed']) {
      const evidence = createEvidence('suite', { directory: join(directory, status) });
      const screens = await inspectScreens({ screens: [{ key: 'card', maxPixels: 0 }] }, child.directory, baseline, evidence);
      const summary = { baseline: { ...baseline }, results: [{ id: 'card', status: 'passed', screens }, { id: 'other', status }] };
      await reviewScreens(summary, evidence);
      if (status !== 'passed') {
        expect(summary.baseline.confirmed).toBeUndefined();
        expect(readFileSync(expected)).toEqual(original);
      } else {
        expect(summary.baseline).toMatchObject({ reason, confirmed: true });
        expect(readFileSync(expected)).toEqual(readFileSync(actual));
        const copy = label => readFileSync(join(evidence.directory, evidence.data.artifacts.find(item => item.label === label).path));
        expect(copy('expected:card')).toEqual(original);
        expect(copy('screen:card')).toEqual(readFileSync(actual));
      }
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});
