import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startExplorerMemorySampling } from '../infrastructure/explorerMemory.mjs';
import { frameSheet } from '../infrastructure/frameSheet.mjs';
import { writeArtifact } from '../infrastructure/instanceStore.mjs';
import { readPilotInventory, scanDiagnosticCopy } from './probeExplorerInventory.mjs';
import { runOverviewPilot, runSettingsPilot, runSidebarPilot } from './probeExplorerPilots.mjs';
import { createProbeExplorerRun } from './probeExplorerRun.mjs';
import { changeProbeInstance, probeStatus } from './probeInstances.mjs';
import { readStoppedProbeSeed, requireUnusedProbeName } from './probeSyntheticSeed.mjs';

const pilots = { sidebar: runSidebarPilot, overview: runOverviewPilot, settings: runSettingsPilot };

export async function runProbeExplorer({ pilot, name, from, maxActions, connect }) {
  requireUnusedProbeName(name);
  const { seed, cloneData } = readStoppedProbeSeed(from);
  const inventory = readPilotInventory(pilot);
  const copyReferences = scanDiagnosticCopy();
  const seedDatabase = join(cloneData, 'workspace', 'workspace.sqlite');
  const seedDigest = () => createHash('sha256').update(readFileSync(seedDatabase)).digest('hex');
  const beforeSeed = seedDigest();
  const launch = { name, explore: true, window: 'hidden' };
  const session = await changeProbeInstance('up', launch, { fresh: true, 'clone-data': cloneData });
  const started = performance.now();
  const stopSampling = startExplorerMemorySampling(session.root);
  let cdp;
  let run;
  let failure;
  let budgetExhausted = false;
  let stopped;
  let elapsed;
  let memory;
  try {
    ({ cdp } = await connect());
    run = await createProbeExplorerRun({ cdp, session, pilot, inventory, maxActions });
    await pilots[pilot](run, seed);
  } catch (error) {
    if (error.code === 'ACTION_BUDGET') budgetExhausted = true;
    else failure = { code: error.code ?? 'EXPLORATION_FAILED', message: error.message };
  } finally {
    elapsed = performance.now() - started;
    memory = stopSampling();
    cdp?.close();
    stopped = await changeProbeInstance('stop', launch);
  }
  const { relaunches = 0, stopReason } = probeStatus(name);
  const rows = run?.coverage.rows() ?? inventory.map(entry => ({ ...entry, status: 'unreached' }));
  const counts = Object.fromEntries(['verified', 'exercised-smoke', 'blocked-by-precondition', 'unreached'].map(status =>
    [status, rows.filter(entry => entry.status === status).length]));
  const findings = [
    ...(run?.actions ?? []).flatMap(action => (action.rules ?? []).filter(rule => rule.outcome === 'finding').map(rule => ({
      action: action.label, ...rule,
    }))),
    ...(run?.comparisons ?? []).filter(rule => rule.outcome === 'finding'),
    ...(relaunches || (stopReason && stopReason !== 'requested') ? [{ rule: 'errors', outcome: 'finding', relaunches, stopReason }] : []),
  ];
  const actions = run?.actionCount ?? 0;
  const sourceDatabaseUnchanged = beforeSeed === seedDigest();
  if (!sourceDatabaseUnchanged) {
    failure = { code: 'SEED_CHANGED', message: '运行期间合成种子数据库发生变化' };
  }
  const report = {
    version: 1, pilot, gitHead: session.gitHead, seed: { from, size: seed.size, projects: seed.projectCount, documents: seed.documents },
    clone: { ...session.dataClone, sourceDatabaseUnchanged }, budgetExhausted, failure, counts, rows, actions: run?.actions ?? [],
    comparisons: run?.comparisons ?? [], findings, checkpoints: run?.checkpoints ?? [],
    execution: {
      relaunches, stopReason, actions, elapsedMs: Math.round(elapsed),
      actionsPerMinute: Math.round(actions * 60_000 / elapsed), memory, cleanup: stopped.cleanup,
    },
    exclusions: [
      { action: '登录或 OAuth', reason: '需要受控授权回调' },
      { action: '外部服务请求', reason: '只对显式配置的本机模型夹具发起请求' },
      { action: '系统或跨应用剪贴板、系统文件输入', reason: '探索只使用页面内的合成剪贴板和取消式原生选框' },
    ],
  };
  const destinationPatterns = {
    log: /日志|\blogs?\b/iu, console: /控制台|\bconsole\b/iu, diagnostics: /诊断|\bdiagnostics?\b/iu,
  };
  const visibleNames = [...(run?.visibleNames ?? [])];
  const copyReview = copyReferences.map(reference => ({
    ...reference, destinations: reference.references.map(id => ({
      id, visibleControls: visibleNames.filter(name => destinationPatterns[id].test(name)),
    })),
  }));
  const artifacts = [writeArtifact(session.root, 'coverage-ledger', 'json', JSON.stringify(report, null, 2))];
  artifacts.push(writeArtifact(session.root, 'diagnostic-copy', 'json', JSON.stringify(copyReview, null, 2)));
  if (run?.frames.length) artifacts.push(await frameSheet(session.root, run.frames));
  return { ok: !failure, failure, pilot, counts, actions, findings: findings.length, budgetExhausted, artifacts };
}
