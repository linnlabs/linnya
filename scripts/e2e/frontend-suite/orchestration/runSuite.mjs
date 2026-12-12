import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureFreshBuild } from '../../../development/features/desktop-probe/orchestration/probeBuild.mjs';
import { createEvidence, failureOf } from '../../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { baselineOptions, confirmUpdate, describeMismatch, inspectScreens } from './baselines.mjs';

function execute(command, args, log, env) {
  const fd = openSync(log, 'a', 0o600);
  try {
    const child = spawn(command, args, { stdio: ['ignore', fd, fd], env });
    return new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
  } finally {
    closeSync(fd);
  }
}

async function prepare(items, directory) {
  const started = performance.now();
  const scripts = [];
  // 探针只判断开发后端新鲜度。远程 catalog 会直接使用同版 ZIP，完整套件要重建 Renderer 制品。
  if (items.some(item => item.bundled)) scripts.push('package:plugins:official', 'prepare:extra-resources');
  if (items.some(item => item.cli)) scripts.push('build:linnya-cli');
  const log = join(directory, 'prepare.log');
  for (const script of scripts) {
    console.log(`准备 ${script}`);
    const { code, signal } = await execute('pnpm', ['run', script], log, process.env);
    if (code !== 0) throw new Error(`${script} 失败 (${signal ?? code})，见 ${log}`);
  }
  const build = await ensureFreshBuild();
  return { scripts, build, durationMs: Math.round(performance.now() - started) };
}

async function runScenario(item, baseline, evidence) {
  const folder = join(evidence.directory, item.id);
  mkdirSync(folder);
  const log = join(folder, 'run.log');
  const env = {
    ...process.env, ACCEPTANCE_EVIDENCE_DIR: folder, LINNYA_PROBE_WINDOW: 'hidden',
    KNOWLEDGE_PLUGIN_MODE: item.bundled ? 'bundled' : 'dev',
  };
  // 独立会话不能接管开发者在环境中指定的既有实例。
  delete env.KNOWLEDGE_PROBE_NAME;
  delete env.LINNYA_PROBE_BUNDLED_PLUGIN_ROOT;
  const exit = await execute(process.execPath, ['--import', 'tsx', item.file, ...item.args], log, env);
  if (exit.code !== 0) return { ...exit, status: 'failed', reason: `退出 ${exit.signal ?? exit.code}，见 ${log}` };
  const screens = item.screens ? await inspectScreens(item, folder, baseline, evidence) : [];
  return { ...exit, status: 'passed', screens };
}

async function reviewScreens(summary, evidence) {
  const mismatches = row => (row.screens ?? []).filter(screen => screen.status !== 'matched');
  const changes = summary.results.flatMap(mismatches);
  if (summary.baseline.update && changes.length && summary.results.every(row => row.status === 'passed')) {
    summary.baseline.confirmed = await confirmUpdate(changes, summary.baseline.directory);
  }
  for (const row of summary.results) {
    const problems = mismatches(row);
    if (problems.length && !summary.baseline.confirmed) {
      row.status = 'failed';
      row.reason = problems.map(describeMismatch).join('；');
      row.failure = { kind: problems.some(screen => screen.status === 'missing') ? 'error' : 'assertion', message: row.reason };
    }
    const failure = row.status === 'failed' ? row.failure ?? { kind: 'error', message: row.reason } : undefined;
    evidence.record(row.id, row.status, failure);
  }
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export async function runSuite(plan, options) {
  const started = performance.now();
  const baseline = baselineOptions(options, plan);
  const evidence = createEvidence('frontend-acceptance', { files: plan.map(item => item.file) });
  const summary = {
    baseline,
    suite: options.suite, command: process.argv.slice(2), commit: git('rev-parse', 'HEAD'),
    changes: git('status', '--short'), platform: process.platform, arch: process.arch,
    startedAt: new Date().toISOString(), results: [],
  };
  const { directory } = evidence;
  console.log(`验收目录 ${directory}`);
  const runnable = plan.filter(item => !item.external);
  if (runnable.length) {
    try { summary.preparation = await prepare(runnable, directory); }
    catch (error) {
      evidence.error(error);
      summary.preparation = { error: error.message };
      console.error(error.message);
    }
  }
  for (const item of plan) {
    const start = performance.now();
    const reason = item.external ?? summary.preparation?.error;
    let result;
    if (reason) {
      result = { status: 'skipped', reason };
    } else {
      console.log(`运行 ${item.id}`);
      try { result = await runScenario(item, baseline, evidence); }
      catch (error) { result = { status: 'failed', reason: error.message, failure: failureOf(error) }; }
    }
    summary.results.push({
      id: item.id, file: item.file, args: item.args, durationMs: Math.round(performance.now() - start), ...result,
    });
  }
  await reviewScreens(summary, evidence);
  const count = status => summary.results.filter(row => row.status === status).length;
  summary.passed = count('passed');
  summary.failed = count('failed');
  summary.skipped = count('skipped');
  summary.durationMs = Math.round(performance.now() - started);
  summary.exitCode = summary.failed || summary.preparation?.error ? 1 : summary.skipped ? 2 : 0;
  const path = join(directory, 'summary.json');
  writeFileSync(path, JSON.stringify(summary, null, 2) + '\n');
  evidence.artifact(path);
  evidence.finish();
  const seconds = ms => `${(ms / 1000).toFixed(2)}s`;
  for (const row of summary.results) {
    console.log([`${row.status.padEnd(7)} ${seconds(row.durationMs).padStart(9)}`, row.id, row.file, row.reason].filter(Boolean).join('  '));
  }
  console.log(`${options.suite} 通过 ${summary.passed}  失败 ${summary.failed}  未运行 ${summary.skipped}  总耗时 ${seconds(summary.durationMs)}（含准备 ${seconds(summary.preparation?.durationMs ?? 0)}）\n${path}`);
  return summary.exitCode;
}
