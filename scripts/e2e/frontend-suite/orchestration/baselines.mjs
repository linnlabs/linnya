import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { compareScreens } from '../functions/compareScreens.mjs';

export function baselineOptions(options, plan) {
  const update = options['update-baseline'] === true;
  if (update && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('更新基线需要人在交互终端查看候选图并确认，不能通过管道或重定向批准');
  }
  if (update && !plan.some(item => item.screens)) throw new Error('所选场景没有登记关键画面');
  const directory = options['baseline-dir'] === undefined
    ? join(homedir(), '.local', 'share', 'linnya', 'frontend-baselines', `${process.platform}-${process.arch}`)
    : resolve(options['baseline-dir']);
  return { update, directory };
}

export async function inspectScreens(item, folder, baseline, evidence) {
  const manifest = JSON.parse(readFileSync(join(folder, 'evidence.json'), 'utf8'));
  const screens = [];
  for (const { key, maxPixels } of item.screens) {
    const matches = manifest.artifacts.filter(artifact => artifact.label === `screen:${key}`);
    if (matches.length !== 1) throw new Error(`${key} 应有一张关键画面，实际 ${matches.length} 张`);
    const actual = join(folder, matches[0].path);
    const expected = join(baseline.directory, `${key}.png`);
    const diff = join(folder, `${key}-diff.png`);
    const comparison = existsSync(expected)
      ? await compareScreens(expected, actual, diff, maxPixels)
      : { status: 'missing' };
    evidence.artifact(actual, `screen:${key}`);
    if (comparison.diff) evidence.artifact(comparison.diff, `diff:${key}`);
    if (comparison.status !== 'matched' && comparison.status !== 'missing') evidence.artifact(expected, `expected:${key}`);
    screens.push({ key, expected, actual, ...comparison });
  }
  return screens;
}

export function describeMismatch(screen) {
  if (screen.status === 'missing') return `${screen.key} 缺少基线 ${screen.expected}，查看 ${screen.actual} 后用 --update-baseline 确认`;
  if (screen.status === 'size') return `${screen.key} 尺寸 ${screen.expectedSize} → ${screen.size}，见 ${screen.actual}`;
  return `${screen.key} 差异 ${screen.changedPixels} 像素，上限 ${screen.maxPixels}，见 ${screen.diff}`;
}

export async function confirmUpdate(screens, directory) {
  for (const screen of screens) {
    console.log(`${describeMismatch(screen)}\n候选 ${screen.actual}\n写入 ${screen.expected}`);
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(`核对以上 ${screens.length} 张图后输入 UPDATE 确认写入基线，其他输入取消：`);
    if (answer !== 'UPDATE') return false;
    // 所有业务检查结束且人已核对本次截图，才允许创建或改写基线。
    mkdirSync(directory, { recursive: true });
    for (const screen of screens) copyFileSync(screen.actual, screen.expected);
    return true;
  } finally {
    terminal.close();
  }
}
