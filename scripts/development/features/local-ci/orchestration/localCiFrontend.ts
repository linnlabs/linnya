import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { summarizeLocalCiFailure } from '../functions/summarizeLocalCiFailure';
import { runCommand, type LocalCiStepResult } from './runLocalCiPlan';

const entry = 'scripts/e2e/frontend-suite/local-ci.mjs';
const selection = z.object({
  base: z.string().min(1), reason: z.string().min(1),
  // ID 会成为命令参数，只允许场景名，路径和选择原因仅用于展示。
  ids: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/u)),
});
const passedSuite = z.object({
  suite: z.literal('quick'), baseline: z.object({ update: z.literal(false) }),
  results: z.array(z.object({ id: z.string(), status: z.literal('passed') })),
});

/** 在被测检出里读取映射和共同祖先，不能用启动 CI 的工作副本里的未提交规则。 */
export function planLocalCiFrontend(root: string, platform = process.platform) {
  const started = Date.now();
  if (platform !== 'darwin') return { base: undefined, reason: `不在本平台运行（${platform}）`, ids: [], selectionMs: 0 };
  const output = execFileSync(process.execPath, [entry, '--plan'], { cwd: root, encoding: 'utf8' });
  const plan = selection.parse(JSON.parse(output));
  return { ...plan, selectionMs: Date.now() - started };
}

/** 命令退出 0 也不足以证明每个选中的场景都跑过，必须逐项核对本轮只读回执。 */
function checkResults(directory: string, ids: readonly string[]): void {
  const { results } = passedSuite.parse(JSON.parse(readFileSync(join(directory, 'summary.json'), 'utf8')));
  if (results.length !== ids.length || results.some((row, index) => row.id !== ids[index])) {
    throw new Error(`应执行 ${ids.join('、')}，实际执行 ${results.map(row => row.id).join('、')}`);
  }
}

export async function runLocalCiFrontend(
  plan: ReturnType<typeof planLocalCiFrontend>,
  options: { root: string; logDirectory: string; signal: AbortSignal; env: Readonly<Record<string, string>> },
): Promise<LocalCiStepResult> {
  const step = { key: 'local/frontend-quick', jobLabel: '本地 CI', name: '前端快速验收', kind: 'loadSensitive' } as const;
  if (!plan.ids.length) return { ...step, outcome: 'skipped', note: plan.reason, durationMs: 0 };
  const started = Date.now();
  const log = join(options.logDirectory, 'frontend-quick.log');
  const directory = mkdtempSync(join(options.logDirectory, 'frontend-quick-'));
  // 旧执行线全部沿用时，这份干净检出连依赖也没有。开发制品仍由套件按新旧补构建。
  const install = existsSync(join(options.root, 'node_modules/.modules.yaml')) ? '' : 'pnpm install --frozen-lockfile && ';
  let ok = await runCommand({
    ...options, step: { env: { ACCEPTANCE_EVIDENCE_DIR: directory } },
    command: `${install}node ${entry} --run ${plan.ids.join(' ')}`,
    logFile: log, runnerTemp: join(options.logDirectory, 'runner-temp', 'frontend-quick'),
  });
  if (ok) {
    try {
      checkResults(directory, plan.ids);
    } catch (error) {
      appendFileSync(log, `前端快速验收回执不完整：${error instanceof Error ? error.message : String(error)}\n`);
      ok = false;
    }
  }
  return {
    ...step, log, note: directory, outcome: ok ? 'success' : 'failure', durationMs: Date.now() - started,
    ...(!ok && { failureDigest: summarizeLocalCiFailure(readFileSync(log, 'utf8'), step.kind) }),
  };
}
