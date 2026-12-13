import { copyFileSync, existsSync, fstatSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { compareScreens } from '../functions/compareScreens.mjs';

export function baselineOptions(options, plan) {
  const update = options['update-baseline'] === true;
  const reason = options.reason?.trim();
  if (update && reason !== undefined) {
    if (!reason || reason === 'UPDATE') throw new Error('--reason 需说明画面变化对应的已验收改动');
    // 非交互确认只认命令行说明。shell 管道是 FIFO，Node 子进程的 pipe 也可能是 socket。
    const input = fstatSync(0);
    if (input.isFIFO() || input.isSocket()) throw new Error('不能通过管道批准更新基线，请断开标准输入后用 --reason 说明已验收改动');
  } else if (update && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('更新基线需在交互终端核图确认，或用 --reason 说明对应的已验收改动，不能通过管道或重定向批准');
  }
  if (update && !plan.some(item => item.screens)) throw new Error('所选场景没有登记关键画面');
  const directory = options['baseline-dir'] === undefined
    ? join(homedir(), '.local', 'share', 'linnya', 'frontend-baselines', `${process.platform}-${process.arch}`)
    : resolve(options['baseline-dir']);
  return { update, directory, reason };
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

export async function confirmUpdate(screens, { directory, reason }) {
  for (const screen of screens) {
    console.log(`${describeMismatch(screen)}\n候选 ${screen.actual}\n写入 ${screen.expected}`);
  }
  if (reason) {
    console.log(`更新基线依据：${reason}`);
  } else {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await terminal.question(`核对以上 ${screens.length} 张图后输入 UPDATE 确认写入基线，其他输入取消：`);
      if (answer !== 'UPDATE') return false;
    } finally {
      terminal.close();
    }
  }
  mkdirSync(directory, { recursive: true });
  for (const screen of screens) copyFileSync(screen.actual, screen.expected);
  return true;
}
