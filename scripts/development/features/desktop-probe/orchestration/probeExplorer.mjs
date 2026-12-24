import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startExplorerMemorySampling } from '../infrastructure/explorerMemory.mjs';
import { instanceRoot, writeArtifact } from '../infrastructure/instanceStore.mjs';
import { createExplorerAudit } from '../infrastructure/explorerAudit.mjs';
import { readPilotInventory, scanDiagnosticCopy } from './probeExplorerInventory.mjs';
import { runOverviewPilot, runSettingsPilot, runSidebarPilot } from './probeExplorerPilots.mjs';
import { exerciseEditorTransitions } from './probeEditorTransitions.mjs';
import { exploreEditorFrontier } from './probeEditorFrontier.mjs';
import { exerciseEditorChecks, runEditorPilot } from './probeEditorPilot.mjs';
import { ProbeError } from '../definitions/probeContract.mjs';
import { createProbeExplorerRun } from './probeExplorerRun.mjs';
import { changeProbeInstance, probeStatus } from './probeInstances.mjs';
import { readStoppedProbeSeed, requireUnusedProbeName } from './probeSyntheticSeed.mjs';
import { createCoverageLedger } from '../functions/probeCoverage.mjs';
import { createExplorationBudget } from '../functions/probeExplorerRules.mjs';
import { exploreFrontier } from './probeFrontier.mjs';
import { copySeedAppData, prepareConversationFixture, prepareConversationWorkFiles, prepareOverviewFixture } from './probeOverviewFixture.mjs';
import { exerciseEmptyBoard, exerciseOverviewConversations, exerciseOverviewCoverage, exerciseSavedFilterEdits } from './probeOverviewCoverage.mjs';
import { exerciseSidebarAssets } from './probeSidebarAssets.mjs';
import { exerciseSettingsCoverage, prepareOfflineModelCatalog } from './probeSettingsCoverage.mjs';
import { summarizePilotCoverage } from '../functions/explorerPreconditions.mjs';

const pilots = { editor: runEditorPilot, sidebar: runSidebarPilot, overview: runOverviewPilot, settings: runSettingsPilot };

export async function runProbeExplorer({ pilot, name, from, maxActions, maxSeconds, checksOnly, connect }) {
  requireUnusedProbeName(name);
  const { seed, cloneData } = readStoppedProbeSeed(from);
  for (const kind of ['chat', 'editor', 'slides', 'canvas', 'base']) {
    if ((pilot === kind) !== (seed.size === kind)) throw new ProbeError('SEED_REQUIRED', `${kind} 试点与种子必须配套使用`);
  }
  const chat = pilot === 'chat' ? await import('./probeChatPilot.mjs') : undefined;
  const slides = pilot === 'slides' ? { ...await import('./probeSlidesPilot.mjs'), ...await import('./probeSlidesFrontier.mjs') } : undefined;
  const canvas = pilot === 'canvas' ? await import('./probeCanvasPilot.mjs') : undefined;
  const base = pilot === 'base' ? await import('./probeBasePilot.mjs') : undefined;
  const inventory = readPilotInventory(pilot);
  const copyReferences = scanDiagnosticCopy();
  const seedDatabase = join(cloneData, 'workspace', 'workspace.sqlite');
  const seedDigest = () => createHash('sha256').update(readFileSync(seedDatabase)).digest('hex');
  const beforeSeed = seedDigest();
  const budget = createExplorationBudget(maxActions, maxSeconds);
  const frontier = { attempts: [], pending: [], blocked: [] };
  const queue = { pending: new Map(), finished: new Set(), blocked: new Map() };
  const root = instanceRoot(name);
  const audit = createExplorerAudit(root, pilot);
  const record = {
    coverage: createCoverageLedger(inventory, pilot), actions: [], audit,
    geometryOrigins: new Map(), comparisons: [], checkpoints: [], visibleNames: new Set(),
  };
  const branches = [];
  const fixtureChecks = [];
  const memory = { samples: [], intervalMs: 1000 };
  let elapsed = 0;
  let session;
  let failure;
  async function fixtureCheck(label, branch, execute) {
    try {
      await execute();
      fixtureChecks.push({ label, branch, outcome: 'pass' });
      return true;
    } catch (error) {
      if (!['NOT_FOUND', 'TARGET_NOT_UNIQUE', 'NOT_VISIBLE', 'STALE_REF', 'HIT_TEST_BLOCKED', 'TIMEOUT'].includes(error.code)) throw error;
      fixtureChecks.push({ label, branch, outcome: 'blocked-by-precondition', code: error.code, message: error.message });
      return false;
    }
  }
  async function fork(instance, regression, traverse, setup = false) {
    budget.consume(0);
    const launch = { name: instance, explore: true, window: 'hidden' };
    session = await changeProbeInstance('up', launch, {
      fresh: true, 'clone-data': cloneData, prepareClone: pilot === 'settings' ? async clone => {
        await prepareOfflineModelCatalog(clone.root);
        // 命令权限 owner 在 App Server 启动时读取各对话的显式档位，须在副本启动前放入夹具。
        await prepareConversationFixture(clone, seed.primary.id, { permissionFixture: true, workFiles: false });
      } : chat ? (clone => chat.prepareChatClone(clone, seed.primary.id, { setup, traverse })) : canvas ? clone => canvas.prepareCanvasClone(clone, seed.canvas) : base ? clone => base.prepareBaseClone(clone) : slides && copySeedAppData,
    });
    const started = performance.now();
    const stopSampling = startExplorerMemorySampling(session.root);
    const branch = branches.length;
    let cdp;
    try {
      ({ cdp } = await connect(instance));
      const run = await createProbeExplorerRun({ cdp, session, pilot, record, budget, branch });
      if (canvas) {
        await canvas.runCanvasPilot({ run, seed, session, cdp, regression, frontier, inventory,
          check: (label, execute) => fixtureCheck(label, branch, execute) });
        return;
      }
      if (base) {
        await base.runBasePilot({ run, seed, session, cdp, regression, frontier, inventory,
          check: (label, execute) => fixtureCheck(label, branch, execute) });
        return;
      }
      if (slides) {
        await slides.allowSyntheticImages(cdp, session.root);
        if (regression) {
          await slides.runSlidesPilot(run, seed);
          await slides.exerciseSlidesChecks(run, seed, (label, execute) => fixtureCheck(label, branch, execute));
        } else await slides.exploreSlidesFrontier(run, { pilot, seed, inventory, frontier, queue, branch },
          (label, execute) => fixtureCheck(label, branch, execute));
        return;
      }
      if (regression && !chat) await pilots[pilot](run, seed);
      const check = (label, execute) => fixtureCheck(label, branch, execute);
      if (setup) return await chat.exploreChatSetup(run, seed, check);
      if (chat) {
        await chat.exploreChat({ cdp, session, run, seed, regression, check, fixtureChecks, pilot, inventory, frontier, queue, branch });
        return;
      }
      if (pilot === 'editor') {
        if (regression) {
          await exerciseEditorChecks(run, seed, check);
          // 中断的检查会留下弹窗，挡住后面每一项；重载回到干净页面，一处过时只损失一项。
          await exerciseEditorTransitions(run, seed, async (label, execute) => {
            if (!await check(label, execute)) await run.reload();
          });
        } else await exploreEditorFrontier(run, { pilot, seed, inventory, frontier, queue, branch }, check);
        return;
      }
      if (traverse) {
        if (pilot === 'settings') mkdirSync(join(session.root, 'home', '.codex'), { recursive: true });
        const projectId = seed.primary.id;
        const firstTraversal = branch === (pilot === 'settings' ? 0 : 1);
        if (firstTraversal) {
          run.startFrontier();
          if (pilot === 'sidebar') {
            await prepareConversationFixture(session, projectId);
            await fixtureCheck('侧栏资源预览与对话', branch, () => exerciseSidebarAssets(run, projectId));
          }
          if (pilot === 'settings') {
            // 开发数据容器先由 Desktop 写入准入状态，工作文件不能先占用这个根目录。
            await prepareConversationWorkFiles(session);
            await exerciseSettingsCoverage(run, (label, execute) => fixtureCheck(label, branch, execute), session);
          }
        }
        if (pilot === 'overview') {
          if (firstTraversal) await fixtureCheck('无字段的空看板', branch, () => exerciseEmptyBoard(run, projectId));
          await prepareOverviewFixture(session, projectId);
          if (firstTraversal) {
            await run.reload();
            await fixtureCheck('看板与固定条件', branch, () => exerciseOverviewCoverage(run, projectId));
            await fixtureCheck('对话的改动文档和工作文件', branch, () => exerciseOverviewConversations(run, projectId));
            await fixtureCheck('筛选修改与键盘关闭', branch, () => exerciseSavedFilterEdits(run, projectId));
          }
        }
        await exploreFrontier(run, { pilot, seed, inventory, frontier, queue, branch });
      }
    } finally {
      const measurements = stopSampling();
      for (const sample of measurements.samples) memory.samples.push({ ...sample, branch, elapsedMs: sample.elapsedMs + elapsed });
      if (measurements.readError) memory.readError = measurements.readError;
      elapsed += Math.round(performance.now() - started);
      cdp?.close();
      const stopped = await changeProbeInstance('stop', launch, { discardClone: session });
      const { relaunches = 0, stopReason } = probeStatus(instance);
      branches.push({ regression, traverse, relaunches, stopReason, discarded: true, cleanup: stopped.cleanup });
    }
  }
  try {
    // 删除文档与保存筛选均是专项重放的最后一步，遍历另开干净分叉。设置沿用已保存的回环模型作为前置。
    await fork(name, true, pilot === 'settings');
    if (!checksOnly && pilot !== 'settings') await fork(canvas || base ? `${name.slice(0, 36)}-${randomUUID().slice(0, 10)}` : `frontier-${randomUUID()}`, false, true);
    // 上一个危险动作已丢弃整个分叉。队列只保留结构 ID 和复原路径，不持有旧窗口或元素引用。
    while (queue.pending.size || queue.moreSurfaces) await fork(`frontier-${randomUUID()}`, pilot === 'settings', true);
    if (chat && !checksOnly) await fork(`frontier-${randomUUID()}`, false, false, true);
  } catch (error) {
    if (!session) throw error;
    if (error.code !== 'ACTION_BUDGET') failure = { code: error.code ?? 'EXPLORATION_FAILED', message: error.message };
  }
  const limits = budget.snapshot();
  const budgetExhausted = Boolean(limits.exhausted);
  const { rows, totals } = summarizePilotCoverage(record.coverage.rows(), record.actions, limits);
  const relaunches = branches.reduce((sum, branch) => sum + branch.relaunches, 0);
  const stopReason = branches.find(branch => branch.stopReason !== 'requested')?.stopReason ?? 'requested';
  const cleanup = {
    observed: branches.reduce((sum, branch) => sum + branch.cleanup.observed, 0),
    remaining: branches.flatMap(branch => branch.cleanup.remaining),
  };
  memory.peakDesktopRssKiB = Math.max(0, ...memory.samples.map(sample => sample.desktopRssKiB));
  memory.peakInstanceRssKiB = Math.max(0, ...memory.samples.map(sample => sample.instanceRssKiB));
  const counts = Object.fromEntries(['verified', 'exercised-smoke', 'blocked-by-precondition', 'unreached'].map(status =>
    [status, rows.filter(entry => entry.status === status).length]));
  const findings = [
    ...record.actions.flatMap(action => (action.rules ?? []).filter(rule => rule.outcome === 'finding').map(rule => ({
      action: action.label, ...rule,
    }))),
    ...record.comparisons.filter(rule => rule.outcome === 'finding'),
    ...(relaunches || (stopReason && stopReason !== 'requested') ? [{ rule: 'errors', outcome: 'finding', relaunches, stopReason }] : []),
  ];
  const actions = limits.actions;
  const sourceDatabaseUnchanged = beforeSeed === seedDigest();
  if (!sourceDatabaseUnchanged) {
    failure = { code: 'SEED_CHANGED', message: '运行期间合成种子数据库发生变化' };
  }
  const report = {
    version: 1, pilot, checksOnly, gitHead: session.gitHead, seed: { from, size: seed.size, projects: seed.projectCount, documents: seed.documents },
    clone: { ...session.dataClone, sourceDatabaseUnchanged, sha256: beforeSeed }, budgetExhausted, limits, failure,
    counts, totals, rows, actions: record.actions, frontier, fixtureChecks,
    comparisons: record.comparisons, findings, checkpoints: record.checkpoints,
    screenshots: audit.screenshots(),
    execution: {
      relaunches, stopReason, actions, elapsedMs: Math.round(elapsed),
      actionsPerMinute: Math.round(actions * 60_000 / elapsed), memory, cleanup, branches,
    },
    exclusions: [
      { action: '登录或 OAuth', reason: '需要受控授权回调' },
      { action: '外部服务请求', reason: '只对显式配置的本机模型夹具发起请求' },
      { action: '系统或跨应用剪贴板、系统文件输入', reason: canvas || base ? '只用隔离剪贴板和副本内合成的 PNG，文件选择由探针接管' : chat ? '只用内存剪贴板和副本内的合成 PNG，系统下载已拦截' : '探索只使用页面内的合成剪贴板和取消式原生选框' },
    ],
  };
  const destinationPatterns = {
    log: /日志|\blogs?\b/iu, console: /控制台|\bconsole\b/iu, diagnostics: /诊断|\bdiagnostics?\b/iu,
  };
  const visibleNames = [...record.visibleNames];
  const copyReview = copyReferences.map(reference => ({
    ...reference, destinations: reference.references.map(id => ({
      id, visibleControls: visibleNames.filter(name => destinationPatterns[id].test(name)),
    })),
  }));
  const artifacts = [writeArtifact(root, 'coverage-ledger', 'json', JSON.stringify(report, null, 2))];
  artifacts.push(writeArtifact(root, 'diagnostic-copy', 'json', JSON.stringify(copyReview, null, 2)));
  artifacts.push(...audit.artifacts(record.actions));
  return { ok: !failure, failure, pilot, counts, totals, actions, findings: findings.length, budgetExhausted, artifacts };
}
