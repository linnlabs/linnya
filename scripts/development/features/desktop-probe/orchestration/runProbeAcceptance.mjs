import { fileURLToPath } from 'node:url';
import { createEvidence } from '../../../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { acceptance } from '../acceptance/probeAcceptance.mjs';
import { headerScenario } from '../acceptance/header.scenario.mjs';
import { overviewScenario } from '../acceptance/overview.scenario.mjs';
import { perfScenario } from '../acceptance/perf.scenario.mjs';
import { settingsTransitionScenario } from '../acceptance/settingsTransition.scenario.mjs';
import { sidebarToggleScenario } from '../acceptance/sidebarToggle.scenario.mjs';
import { suggestionMenuScenario } from '../acceptance/suggestionMenu.scenario.mjs';
import { repoRoot } from '../definitions/probeContract.mjs';
import { usage } from '../functions/parseProbeArgs.mjs';

/** 已登记场景。files 列出会改变断言结果的场景、判定函数和夹具，回执据此核对证据没有被换过。 */
export const probeAcceptanceScenarios = {
  'settings-transition': {
    evidence: 'settings-transition', run: settingsTransitionScenario,
    files: ['../acceptance/settingsTransition.scenario.mjs'],
  },
  'sidebar-toggle': {
    evidence: 'sidebar-toggle', run: sidebarToggleScenario,
    files: ['../acceptance/sidebarToggle.scenario.mjs', '../acceptance/fixtureDocument.mjs', './probeFixtures.mjs'],
  },
  'suggestion-menu': {
    evidence: 'suggestion-menu', run: suggestionMenuScenario,
    files: ['../acceptance/suggestionMenu.scenario.mjs', '../acceptance/fixtureDocument.mjs', '../functions/suggestionEntrance.mjs',
      '../functions/customModelExpression.mjs', '../functions/rendererStore.mjs', './probeFixtures.mjs'],
  },
  overview: {
    evidence: 'desktop-overview', run: overviewScenario,
    files: ['../acceptance/overview.scenario.mjs', './probeFixtures.mjs'],
  },
  header: {
    evidence: 'desktop-header', run: headerScenario,
    files: ['../acceptance/header.scenario.mjs', '../functions/headerInvariants.mjs', '../functions/rendererStore.mjs',
      '../functions/updateStateFixture.mjs', './probeFixtures.mjs', './probePage.mjs'],
  },
  perf: {
    evidence: 'desktop-perf', run: perfScenario,
    files: [
      '../acceptance/perf.scenario.mjs',
      '../functions/perfRegression.mjs',
      './probePerf.mjs',
      './probeFixtures.mjs',
      './probeSupervisor.mjs',
      '../../dev-recording/infrastructure/observePage.mjs',
      '../../dev-recording/infrastructure/sampleLongFrames.mjs',
      '../../dev-recording/functions/frameHotspots.mjs',
    ],
  },
};

export async function executeProbeAcceptance(positionals, {
  scenarios = probeAcceptanceScenarios,
  createAcceptance = acceptance,
  evidenceDirectory,
  evidenceRoot = repoRoot,
} = {}) {
  const scenario = positionals.length === 1 ? scenarios[positionals[0]] : undefined;
  if (!scenario) {
    usage(
      'accept 需要一个已登记场景',
      '用 pnpm -s probe accept overview 验收导航、概览、菜单、列宽和 Slides 打开；accept header 扫描标题栏几何不变量；accept settings-transition 验证设置弹窗进出场定格；accept sidebar-toggle 验证左侧栏收放时侧栏与正文边缘逐帧重合；accept suggestion-menu 验证随输入弹出的建议菜单；accept perf 运行隐藏窗口冷启动/首动效性能回归与预算评估。',
    );
  }
  const evidence = createEvidence(scenario.evidence, {
    root: evidenceRoot,
    ...(evidenceDirectory ? { directory: evidenceDirectory } : {}),
    files: [import.meta.url, '../acceptance/probeAcceptance.mjs', ...scenario.files]
      .map(file => fileURLToPath(new URL(file, import.meta.url))),
  });
  // 每次验收拥有新实例，不能复用用户正在调试的 default 或克隆数据。
  const test = createAcceptance(`accept-${process.pid}`, { evidence });
  const extra = {};
  const attachReport = (key, value) => { extra[key] = value; };
  let failed;
  try {
    const up = await test.run('up', '--size', '1400x900', '--mode', 'dev');
    await scenario.run(test, evidence, { up, attachReport });
  } catch (error) {
    failed = error;
    // check 内的失败已经记录；启动错误仍需单独列出。
    if (!evidence.data.checks.some(check => check.status === 'failed')) evidence.error(error);
    try { await test.run('shot'); }
    catch (captureError) { evidence.error(captureError); }
  } finally {
    try { evidence.json('cleanup', await test.finish({ clean: !failed })); }
    catch (error) { evidence.error(error); failed ??= error; }
  }
  const result = evidence.finish();
  const errorCode = extra.perf?.gate?.state === 'failed' && failed?.code === 'ERR_ASSERTION'
    ? 'PERF_BUDGET_EXCEEDED'
    : (failed?.code ?? 'ACCEPTANCE_FAILED');
  return {
    ok: !failed,
    ...result,
    ...extra,
    ...(failed ? { error: { code: errorCode, message: failed.message } } : {}),
  };
}

export function runProbeAcceptance(positionals) {
  return executeProbeAcceptance(positionals);
}
