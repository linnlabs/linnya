import { readFileSync } from 'node:fs';
import { ProbeError } from '../definitions/probeContract.mjs';
import { DEFAULT_PRUNE_DAYS } from '../functions/instancePrunePolicy.mjs';
import { launchOptions, numberOption, oneOf, parseProbeArgs, usage } from '../functions/parseProbeArgs.mjs';
import { readDesktopMainInspector } from '../functions/desktopLaunchMarkers.mjs';
import { resolveModifierKeys } from '../functions/probeKeys.mjs';
import { connectCdp, evaluate, findPage, unwrapCdpResult } from '../infrastructure/cdpClient.mjs';
import { readOptional } from '../infrastructure/instanceStore.mjs';
import { readProbeEffects } from '../infrastructure/probeEffectJournal.mjs';
import { performAction } from './probeActions.mjs';
import { changeProbeInstance, listProbes, probeStatus, requireReady } from './probeInstances.mjs';
import { probeLogs, shotPage, snapshotPage, waitForPage } from './probeObservation.mjs';
import { pageFacts, reloadProbePage } from './probePage.mjs';
import { pruneBeforeUp, pruneProbeInstances } from './probePrune.mjs';

const actionCommands = new Set(['click', 'dblclick', 'hover', 'type', 'press', 'drag', 'scroll']);

function numericList(raw, length, label) {
  const values = raw.split(',');
  if (values.length !== length) usage(`${label} 需要 ${length} 个逗号分隔的数字`);
  return values.map(value => numberOption(value, label, { min: -Infinity }));
}

export function probeTarget(raw) {
  if (raw.startsWith('@')) return { ref: raw };
  if (raw.startsWith('text=')) {
    if (raw.length === 5) usage('text= 后需要文字');
    return { text: raw.slice(5) };
  }
  return { selector: raw };
}

function actionTarget(raw, values) {
  const targets = [raw, values.selector, values.at].filter(value => value !== undefined);
  if (targets.length !== 1) usage('需要一个目标 @引用、--selector 或 --at');
  return values.at !== undefined ? { point: numericList(values.at, 2, '--at') } : probeTarget(targets[0]);
}

function parseAction({ command, values, positionals }) {
  const [first, second] = positionals;
  if (command === 'type' || command === 'press') {
    if (first === undefined || positionals.length > (command === 'type' ? 2 : 1)) usage(`${command} 参数无效`);
    return command === 'type' ? { command, text: first, target: second && probeTarget(second) } : { command, key: first };
  }
  if (positionals.length > 1) usage('只接受一个目标');
  const target = actionTarget(first, values);
  const options = { command, target };
  if (command === 'drag') {
    if (Boolean(values.by) === Boolean(values.to)) usage('drag 需要 --by 或 --to');
    const follow = values['expect-follow'];
    if (follow !== undefined && !values.sample) usage('--expect-follow 需要 --sample');
    return {
      ...options,
      by: values.by && numericList(values.by, 2, '--by'),
      to: values.to && probeTarget(values.to),
      steps: numberOption(values.steps ?? '10', '--steps', { min: 1, max: 100, integer: true }),
      sample: values.sample,
      follow: follow && oneOf(follow, ['x', 'y'], '--expect-follow'),
      tolerance: numberOption(values.tolerance ?? '2', '--tolerance'),
      modifiers: values.modifiers ? resolveModifierKeys(values.modifiers) : [],
    };
  }
  if (command === 'scroll') {
    if (values.dy === undefined && values.dx === undefined) usage('scroll 需要 --dy 或 --dx');
    return { ...options, dx: numberOption(values.dx ?? '0', '--dx', { min: -Infinity }), dy: numberOption(values.dy ?? '0', '--dy', { min: -Infinity }) };
  }
  if (values.button) options.button = oneOf(values.button, ['left', 'right', 'middle'], '--button');
  return options;
}

export function createProbeClient({ name = 'default' } = {}) {
  return {
    async run(command, ...args) {
      const parsed = parseProbeArgs([command, '--name', name, ...args]);
      return runProbeCommand(parsed);
    },
  };
}

export async function connectProbePage(name) {
  const session = requireReady(name);
  const target = await findPage(session.cdpPort, session.viteUrl);
  if (!target) throw new ProbeError('NOT_RUNNING', '找不到该实例的 Renderer');
  return { session, cdp: await connectCdp(target.webSocketDebuggerUrl) };
}

/** 在 Main 求值，用于造窗口状态等 Renderer 碰不到的条件；命令行 API 提供 require。 */
export async function evaluateMain(session, expression) {
  const url = readDesktopMainInspector(readOptional(session.logs.desktop));
  if (!url) throw new ProbeError('NOT_RUNNING', '找不到 Main 调试口', '实例由旧版探针启动：运行 pnpm -s probe restart');
  const cdp = await connectCdp(url);
  try {
    return unwrapCdpResult(await cdp.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true,
    }));
  } finally {
    cdp.close();
  }
}

/** 只读页面命令：隔离探针实例与 --attach 附着会话共用。未处理时返回 undefined。 */
async function runReadOnlyPageCommand(cdp, session, { command, values, positionals }) {
  if (command === 'eval') {
    if (positionals.length !== 1) usage('eval 需要一个 JavaScript 表达式');
    return { value: await evaluate(cdp, positionals[0]) };
  }
  if (command === 'wait') return await waitForPage(cdp, values);
  if (command === 'fonts') {
    if (!positionals.length) usage('fonts 需要至少一个目标：@引用、选择器或 text=<文字>');
    const { inspectFonts } = await import('./probeFonts.mjs');
    return await inspectFonts(cdp, positionals.map(probeTarget));
  }
  if (command === 'snapshot') {
    if (positionals.length) usage('snapshot 用 --within 指定范围、--grep 过滤文字');
    return await snapshotPage(cdp, session, {
      target: values.within && probeTarget(values.within), all: values.all, json: values.json,
      grep: values.grep, roles: values.role && new Set(values.role.split(',')),
      limit: numberOption(values['max-lines'] ?? '50', '--max-lines', { min: 1, max: 1000, integer: true }),
    });
  }
  if (command === 'shot') {
    if (positionals.length > 1 || [positionals[0], values.selector, values.clip].filter(Boolean).length > 1) {
      usage('shot 只能指定一种裁剪目标');
    }
    const raw = positionals[0] ?? values.selector;
    return await shotPage(cdp, session, {
      target: raw && probeTarget(raw), clip: values.clip && numericList(values.clip, 4, '--clip'),
      pad: numberOption(values.pad ?? '0', '--pad'), device: values.device, jpeg: values.jpeg,
    });
  }
  return undefined;
}

async function runAttachedCommand(parsed) {
  const { command, values } = parsed;
  const { assertAttachCommand, connectAttachedPage, readAttachedSession } = await import('./probeAttach.mjs');
  assertAttachCommand(command, values);
  const session = readAttachedSession();
  if (command === 'status') {
    const { state, attached, cdpPort, viteUrl, startedAt, logs, rendererLogPresent } = session;
    return { state, attached, cdpPort, viteUrl, startedAt, logs, rendererLogPresent };
  }
  if (command === 'logs') return probeLogs(session, values);
  const cdp = await connectAttachedPage(session);
  try {
    const result = await runReadOnlyPageCommand(cdp, session, parsed);
    if (result === undefined) usage(`--attach 不支持 ${command}`);
    return result;
  } finally {
    cdp.close();
  }
}

export async function runProbeCommand(parsed) {
  const { command, values, positionals } = parsed;
  if (command === 'help') {
    return { commands: parsed.commands, documentation: 'scripts/development/features/desktop-probe/README.md' };
  }
  if (command === 'recordings') return (await import('./readRecordings.mjs')).readRecordings(positionals,values);
  if (command === 'source-ledger') {
    if (positionals.length) usage('source-ledger 不接受位置参数');
    return (await import('./probeSourceLedger.mjs')).readProbeSourceLedger();
  }
  if (command === 'seed') {
    if (positionals.length !== 1) usage('seed 需要 s2、s4、editor、chat、slides、canvas 或 base');
    const size = oneOf(positionals[0], ['s2', 's4', 'editor', 'chat', 'slides', 'canvas', 'base'], '种子规模');
    const projects = numberOption(values.projects ?? (size === 's4' ? '240' : '3'), '--projects',
      { min: 2, max: 500, integer: true });
    return (await import('./probeSyntheticSeed.mjs')).createSyntheticSeed(values.name, size, projects, connectProbePage);
  }
  if (command === 'explore') {
    if (positionals.length !== 1 || !values.from) usage('explore 需要试点 sidebar / overview / settings / editor / chat / slides / canvas / base 和 --from 合成种子');
    const pilot = oneOf(positionals[0], ['sidebar', 'overview', 'settings', 'editor', 'chat', 'slides', 'canvas', 'base'], '试点');
    if (values['checks-only'] && !['editor', 'chat', 'slides', 'canvas', 'base'].includes(pilot)) usage('--checks-only 只适用于编辑器、对话、演示稿、画布和多维表格专项复跑');
    const maxActions = numberOption(values['max-actions'] ?? '650', '--max-actions', { min: 1, max: 1500, integer: true });
    const maxSeconds = numberOption(values['max-seconds'] ?? '420', '--max-seconds', { min: 1, max: 1800, integer: true });
    return (await import('./probeExplorer.mjs')).runProbeExplorer({
      pilot, name: values.name, from: values.from, maxActions, maxSeconds, checksOnly: values['checks-only'], connect: connectProbePage,
    });
  }
  if (command === 'compare-exploration') {
    if (positionals.length !== 2) usage('compare-exploration 需要两份同一试点的覆盖账本');
    const { compareProbeExplorations } = await import('../functions/compareProbeExplorations.mjs');
    const [before, after] = positionals.map(path => JSON.parse(readFileSync(path, 'utf8')));
    return compareProbeExplorations(before, after);
  }
  if (command === 'accept') {
    return (await import('./runProbeAcceptance.mjs')).runProbeAcceptance(positionals);
  }
  if (command === 'prune') {
    if (positionals.length) usage('prune 不接受位置参数');
    return pruneProbeInstances({
      olderThanDays: numberOption(values['older-than'] ?? String(DEFAULT_PRUNE_DAYS), '--older-than', { min: 0, max: 3650 }),
      dryRun: values['dry-run'] ?? false,
    });
  }
  if (values.attach) return runAttachedCommand(parsed);
  if (['up', 'stop', 'restart', 'status'].includes(command)) {
    if (positionals.length) usage(`${command} 不接受位置参数`);
    if (command === 'status') return values.all ? { instances: listProbes() } : probeStatus(values.name);
    if (process.platform !== 'darwin') throw new ProbeError('UNSUPPORTED_PLATFORM', 'Desktop 探针当前支持 macOS');
    // 克隆源可能就是另一个已停止的旧实例，本次启动不能在检查或复制源之前把它回收。
    const pruned = command === 'up' && values['clone-data'] === undefined ? await pruneBeforeUp(values.name) : undefined;
    const result = await changeProbeInstance(command, launchOptions(values), values);
    return pruned ? { ...result, pruned } : result;
  }
  if (command === 'logs') return probeLogs(probeStatus(values.name), values);
  if (command === 'effects') {
    if (positionals.length) usage('effects 不接受位置参数');
    const since = numberOption(values.since ?? '0', '--since', { integer: true });
    return readProbeEffects(probeStatus(values.name), since);
  }
  if (command === 'reply-message-box') {
    if (positionals.length !== 2) usage('reply-message-box 需要请求 ID 和从 0 开始的按钮编号');
    const [id, button] = positionals;
    const response = numberOption(button, '按钮编号', { integer: true });
    const replied = await evaluateMain(requireReady(values.name),
      `globalThis.__linnyaProbeReplyToMessageBox?.(${JSON.stringify(id)}, ${response}) ?? false`);
    if (!replied) usage('消息框未在等待作答，或按钮编号无效', '运行 pnpm -s probe effects 查看请求及结果');
    return { id, response };
  }
  if (command === 'fixture') {
    const { installFixture } = await import('./probeFixtures.mjs');
    return installFixture(requireReady(values.name), positionals, { connectPage: () => connectProbePage(values.name) });
  }
  if (command === 'eval' && values.main) {
    if (positionals.length !== 1) usage('eval --main 需要一个 JavaScript 表达式');
    return { value: await evaluateMain(requireReady(values.name), positionals[0]) };
  }
  const action = actionCommands.has(command) ? parseAction(parsed) : null;
  const { session, cdp } = await connectProbePage(values.name);
  try {
    if (command === 'discover') {
      if (positionals.length || (values['max-hovers'] && !values.hover)) usage('discover 用 --within / --hover 指定 CSS 选择器');
      if (!session.options.explore) throw new ProbeError('NOT_EXPLORING', 'discover 需要探针探索模式', '运行 pnpm -s probe restart --explore');
      const { discoverProbeEntries } = await import('./probeDiscovery.mjs');
      return await discoverProbeEntries(cdp, {
        within: values.within, hover: values.hover,
        maxHovers: numberOption(values['max-hovers'] ?? '20', '--max-hovers', { min: 1, max: 200, integer: true }),
      });
    }
    if (command === 'scheduled-clock') {
      if (positionals.length || (values.clock === undefined && values.timezone === undefined)) {
        usage('scheduled-clock 需要 --clock 或 --timezone；恢复系统值时填 system');
      }
      const overrides = { clock: values.clock === 'system' ? null : values.clock, timezone: values.timezone === 'system' ? null : values.timezone };
      return await evaluate(cdp, `(async () => {
        const { port, token } = await window.electronAPI.invoke('api:get-port');
        const response = await fetch('http://127.0.0.1:' + port + '/api/v1/debug/scheduled-tasks/clock', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Token': token },
          body: JSON.stringify(${JSON.stringify(overrides)}),
        });
        if (!response.ok) throw new Error(await response.text());
        return { applied: true };
      })()`);
    }
    if (action) {
      const before = await pageFacts(cdp);
      const cursor = probeLogs(session).cursor;
      const result = await performAction(cdp, { ...action, isolatedClipboard: session.options.explore });
      const after = await pageFacts(cdp);
      const errors = probeLogs(session, { since: String(cursor), level: 'error', limit: '3' });
      return { ...result, after: { path: after.path, focus: after.focus,
        newLayers: after.layers.filter(layer => !before.layers.some(old => old.role === layer.role && old.label === layer.label)),
        errorCount: errors.total, errors: errors.entries } };
    }
    const readOnly = await runReadOnlyPageCommand(cdp, session, parsed);
    if (readOnly !== undefined) return readOnly;
    if (command === 'reload') {
      return await reloadProbePage(cdp, { toy: session.options?.entry === 'toy' });
    }
    if (command === 'open') {
      if (positionals.length !== 1) usage('open 需要一个对话、文档或项目 ID（或 assistant）');
      const { openWorkspaceObject } = await import('./probeOpen.mjs');
      return await openWorkspaceObject(cdp, session, positionals[0], { overview: values.overview });
    }
    if (command === 'record') {
      const { recordAnimation } = await import('./probeRecording.mjs');
      if (positionals.length !== 1 || !values.target || !parsed.action.length) usage('record 需要 curve / frames、--target 和 -- 后的动作');
      const recorded = parseProbeArgs(parsed.action);
      if (!actionCommands.has(recorded.command)) usage('record 只接受页面动作');
      return await recordAnimation(cdp, session, positionals[0], values, {
        ...parseAction(recorded), isolatedClipboard: session.options.explore,
      });
    }
    usage(`未知页面命令 ${command}`);
  } finally {
    cdp.close();
  }
}
