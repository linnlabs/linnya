import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { inspectScreens } from './orchestration/baselines.mjs';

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

it('从管道发送确认词不会启动基线更新', () => {
  const result = spawnSync(process.execPath, [
    'scripts/e2e/frontend-suite/run.mjs', '--case', 'benchmark', '--update-baseline',
  ], { input: 'UPDATE\n', encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('交互终端');
});
