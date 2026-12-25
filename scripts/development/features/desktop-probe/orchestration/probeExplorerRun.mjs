import { setTimeout as sleep } from 'node:timers/promises';
import { debuglog } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { ProbeError } from '../definitions/probeContract.mjs';
import { compareExplorerScenes, judgeExplorerAction, sceneFingerprint, targetUnavailable } from '../functions/probeExplorerRules.mjs';
import { evaluate, waitFor } from '../infrastructure/cdpClient.mjs';
import { observeExplorerScene } from '../infrastructure/explorerObservation.mjs';
import { readProbeEffects } from '../infrastructure/probeEffectJournal.mjs';
import { clickPoint, performAction } from './probeActions.mjs';
import { discoverProbeEntries } from './probeDiscovery.mjs';
import { capturePage, probeLogs } from './probeObservation.mjs';
import { locateTarget, reloadProbePage, resolveTarget, settlePage } from './probePage.mjs';
import { openWorkspaceObject } from './probeOpen.mjs';

const trace = debuglog('probe-explorer');
const geometryScopes = {
  chat: '.conversation-chat-surface',
  editor: '.document-pane',
  sidebar: 'aside,[role="complementary"]',
  overview: '.project-overview',
  settings: '.settings-modal-overlay',
  slides: '.slides-view',
  canvas: '.linnya-canvas',
  base: '.base-document',
};
// 文档类试点按打开的文档和当前界面命名截图，并在目标消失时记为前置阻塞而不是产品报错。
const documentPilots = ['editor', 'chat', 'slides', 'canvas', 'base'];

export async function createProbeExplorerRun({ cdp, session, pilot, record, budget, branch }) {
  const { coverage, actions, audit, comparisons, checkpoints, visibleNames } = record;
  const { consume } = budget;
  let network = 0;
  let phase = 'regression';
  let region;
  let surface;
  await cdp.send('Network.enable');
  cdp.onEvent(({ method }) => { if (method === 'Network.requestWillBeSent') network++; });

  async function scene(options = {}) {
    const observed = await observeExplorerScene(cdp, options.within, geometryScopes[pilot]);
    const scan = await discoverProbeEntries(cdp, phase === 'regression' && !['editor', 'canvas', 'base'].includes(pilot) ? options : { ...options, pilot, [pilot + 'Region']: region });
    for (const entry of [...scan.entries, ...scan.hovers.flatMap(hover => hover.revealed)]) {
      coverage.see(entry);
      if (entry.visible && !entry.disabled && entry.inView && (entry.listeners.length || entry.nativeControl) && entry.name) {
        visibleNames.add(entry.name);
      }
    }
    for (const file of observed.loadedFiles) coverage.componentLoaded(file);
    const screen = documentPilots.includes(pilot) ? [observed.chat?.pane ?? observed.documentName ?? '初始页面', surface,
      ...observed.layers.map(layer => layer.label || layer.role)].filter(Boolean).join(' · ') : undefined;
    return { ...observed, ...scan, screen };
  }

  const photo = (state, label, flags) => audit.capture(state, {
    label, branch, actionIndex: actions.length ? actions.length - 1 : null, ...flags,
  }, () => capturePage(cdp, { settle: false }));

  async function checkpoint(label, options) {
    const state = await scene(options);
    checkpoints.push({ label, ...sceneFingerprint(state, pilot) });
    // 专项断言可只读局部，但整窗审计必须与动作后的全页使用相同口径才能去重。
    await photo(options?.within ? await scene() : state, label, { checkpoint: true });
    return state;
  }

  async function targetEntry(before, target) {
    if (!target) return null;
    if (target.entry) return target.entry;
    if (target.name) {
      const matching = before.entries.filter(entry =>
        entry.visible && (entry.name === target.name) && (!target.role || entry.role === target.role));
      if (matching.length === 1) return matching[0];
      throw new ProbeError('TARGET_NOT_UNIQUE', `试点目标 ${target.name} 有 ${matching.length} 个匹配项`);
    }
    const index = await evaluate(cdp, `(() => {
      const node = ${target.point ? `document.elementFromPoint(...${JSON.stringify(target.point)})` :
      `document.querySelector(${JSON.stringify(target.selector)})`};
      return node ? ${JSON.stringify(before.entries.map(entry => entry.selector))}.findIndex(selector =>
        node === document.querySelector(selector)) : -1;
    })()`);
    return before.entries[index] ?? null;
  }

  async function measure(label, command, execute, { target, verify, retains = false, closing = false,
    quiet = phase === 'regression' ? 150 : 55, current, restoration } = {}) {
    const before = current ?? await scene();
    if (!actions.length || pilot === 'chat' && actions.at(-1).branch !== branch) await photo(before, '初始页面', { actionIndex: null });
    const candidate = await targetEntry(before, target);
    const direct = candidate ? coverage.see(candidate) : [];
    const step = { label, command, phase, branch, restoration, direct };
    if (candidate?.disabled) {
      coverage.exercise(direct, { blocked: 'disabled-in-dom' });
      actions.push({ ...step, ids: direct, outcome: 'blocked-by-precondition', reason: 'disabled-in-dom' });
      return { before, after: before, ids: direct, blocked: true };
    }
    const cursor = readProbeEffects(session).cursor;
    const logCursor = probeLogs(session, { limit: '1' }).cursor;
    const startRequests = network;
    let result;
    try {
      await evaluate(cdp, 'void (globalThis.__linnyaProbeEvents = new Set())');
      result = await execute(candidate && !target.point ? { selector: candidate.selector } : target);
    } catch (error) {
      coverage.exercise(direct, { blocked: error.code ?? 'action-error' });
      if ((phase === 'frontier' || documentPilots.includes(pilot)) && targetUnavailable(error)) {
        actions.push({ ...step, ids: direct, outcome: 'blocked-by-precondition', reason: error.code });
      } else {
        actions.push({ ...step, ids: direct, outcome: 'finding', failure: error.message,
          rules: [{ rule: 'errors', outcome: 'finding', errors: [error.message] }] });
      }
      throw error;
    }
    if (['editor', 'slides', 'canvas', 'base'].includes(pilot) && result.opened) step.label = `打开 ${result.opened.title} · ${label}`;
    if (quiet) await sleep(quiet);
    let after = await scene();
    if (after.pending) {
      for (let step = 0; step < 4 && after.pending; step++) {
        await sleep(300);
        after = await scene();
      }
    }
    const events = await evaluate(cdp, 'Array.from(globalThis.__linnyaProbeEvents ?? [], key => JSON.parse(key))');
    const ids = [...new Set([...direct, ...coverage.observedBindings(events)])];
    const effects = readProbeEffects(session, cursor).entries;
    const errors = probeLogs(session, { since: String(logCursor), level: 'error', limit: '25' }).entries
      .filter(entry => entry.seq > logCursor);
    const rules = judgeExplorerAction(before, after, {
      scope: pilot, settled: result.settled, effects, errors, network: network - startRequests,
      click: command === 'click' && !retains, closing, target: candidate,
    });
    if (documentPilots.includes(pilot)) {
      // 同一批注可能从打开文档起就在视口外。只让第一次观测阻断动作归因，后续仍保留原始量值和首次动作。
      const geometry = rules.find(rule => rule.rule === 'geometry');
      geometry.issues = geometry.issues.map(issue => ({ ...issue }));
      for (const issue of geometry.issues) {
        const key = JSON.stringify([after.documentName, after.chat?.pane, issue]);
        if (record.geometryOrigins.has(key)) issue.firstAction = record.geometryOrigins.get(key);
        else record.geometryOrigins.set(key, actions.length);
      }
      if (geometry.issues.length && geometry.issues.every(issue => issue.firstAction !== undefined)) geometry.outcome = 'repeated';
    }
    if (verify) {
      const passed = await verify(before, after);
      rules.push({ rule: 'business-assertion', outcome: passed ? 'pass' : 'finding' });
    }
    const finding = rules.some(rule => rule.outcome === 'finding');
    coverage.exercise(ids, { blocked: finding ? 'action-requires-confirmation' : undefined });
    if (verify && !finding) coverage.exercise(direct, { verified: true });
    const measured = { ...step, ids, events, outcome: finding ? 'finding' : 'pass', rules, effects, network: network - startRequests };
    if (pilot === 'canvas') {
      Object.assign(measured, { focus: after.focus, canvas: after.canvas, at: target?.point ?? result.at });
      if (result.from) measured.drag = { from: result.from, to: result.to, baseline: result.baseline, samples: result.samples };
      trace('%d %s %s %j %j', actions.length, step.label, measured.outcome, after.focus?.slice(0, 2), after.canvas?.selection);
    }
    if (pilot === 'base') {
      Object.assign(measured, { focus: after.focus, base: after.base, at: target?.point ?? result.at });
      if (result.from) measured.drag = { from: result.from, to: result.to, baseline: result.baseline, samples: result.samples };
      trace('%d %s %s %j %j', actions.length, step.label, measured.outcome, after.focus?.slice(0, 2), after.base?.viewId);
    }
    actions.push(measured);
    measured.screenshot = await photo(after, label, { finding });
    return { before, after, ids, direct, finding };
  }

  const action = (label, command, target, { current, restoration, ...extra } = {}) => {
    consume(1);
    return measure(label, command, chosen => performAction(cdp, { command, target: chosen, isolatedClipboard: true, ...extra }),
      { target, verify: extra.verify, retains: extra.retains, closing: extra.closing, current, restoration });
  };
  return {
    scene, checkpoint, coverage, actions, comparisons, checkpoints, visibleNames,
    action,
    setSurface(label) { surface = label; },
    setRegion(selector, label) { region = selector; surface = label; },
    startFrontier() { phase = 'frontier'; },
    evaluate: expression => evaluate(cdp, expression),
    // 连续刻度之间不能插入截图或等稳定帧，否则系统把它们当成三次独立平移。
    async wheelBurst(label, target, dy, count) {
      consume(count);
      return measure(label, 'scroll', async chosen => {
        for (let i = 0; i < count; i++) await performAction(cdp, { command: 'scroll', target: chosen, dx: 0, dy }, false);
        return { settled: await settlePage(cdp) };
      }, { target });
    },
    async dropImage(selector, file) {
      consume(1);
      return measure('拖入合成分区图', 'drop', async chosen => {
        const { x, y } = await locateTarget(cdp, chosen);
        const data = { items: [], files: [file], dragOperationsMask: 1 };
        for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
        return { settled: await settlePage(cdp) };
      }, { target: { selector } });
    },
    // HTML 拖放不能靠普通鼠标事件完成。截获浏览器生成的拖动数据，再在落点依次派发进入、经过和放下。
    async dragTo(label, source, destination, { verifyHover } = {}) {
      consume(1);
      return measure(label, 'html-drag', async chosen => {
        const from = await locateTarget(cdp, chosen);
        const to = await locateTarget(cdp, destination, { hit: false });
        let data;
        const off = cdp.onEvent(({ method, params }) => { if (method === 'Input.dragIntercepted') data = params.data; });
        await cdp.send('Input.setInterceptDrags', { enabled: true });
        try {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
          for (let step = 1; step <= 6 && !data; step++) {
            const x = from.x + (to.x - from.x) * step / 6;
            const y = from.y + (to.y - from.y) * step / 6;
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
          }
          await waitFor(() => data, '浏览器拖动数据', 2000);
          const hover = async () => {
            for (const type of ['dragEnter', 'dragOver']) await cdp.send('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data });
            return { settled: true };
          };
          // 文件树落点预览和文件夹拒绝提示只在松手前存在，保留拖动途中的实测结果和截图。
          if (verifyHover) await measure(`${label} · 悬停`, 'drag-over', hover, { verify: verifyHover });
          else await hover();
          await cdp.send('Input.dispatchDragEvent', { type: 'drop', x: to.x, y: to.y, data });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
        } finally {
          off();
          await cdp.send('Input.setInterceptDrags', { enabled: false });
        }
        return { settled: await settlePage(cdp), at: [to.x, to.y] };
      }, { target: source });
    },
    async pasteImage(prepare) {
      consume(1);
      return measure('粘贴合成分区图', 'paste', async () => {
        await evaluate(cdp, `(${prepare})()`);
        return { settled: await settlePage(cdp) };
      });
    },
    async openDocument(id, title) {
      consume(1);
      return measure(title, 'open', () => openWorkspaceObject(cdp, session, id));
    },
    async openOverview(projectId) {
      consume(1);
      return measure('恢复项目概览', 'open', () => openWorkspaceObject(cdp, session, projectId, { overview: true }));
    },
    match: (expression, description) => waitFor(() => evaluate(cdp, expression), description, 3500),
    async reveal(target, label) {
      consume(1);
      // 某些表单底部按钮位于视口坐标内，但仍然被模态框的内部滚动区裁掉。
      const scroll = async () => {
        const objectId = await resolveTarget(cdp, target);
        await cdp.send('DOM.scrollIntoViewIfNeeded', { objectId });
        return { settled: await settlePage(cdp) };
      };
      if (documentPilots.includes(pilot)) return measure(`滚动到目标 · ${label}`, 'reveal', scroll);
      await scroll();
    },
    async treeItem(name) {
      const entry = await scene({ within: '.file-tree-view' });
      const selector = await evaluate(cdp, `(() => {
        const label = [...document.querySelectorAll('.tree-item .item-name')].find(
          node => node.textContent.trim() === ${JSON.stringify(name)});
        const row = label?.closest('.tree-item');
        return row && ${JSON.stringify(entry.entries.map(item => item.selector))}.find(path => document.querySelector(path) === row);
      })()`);
      if (!selector) throw new ProbeError('NOT_FOUND', `文件树没有 ${name}`);
      return { selector };
    },
    readNode(project, name) {
      const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
      try {
        return db.prepare('SELECT id, parent_id, deleted_at FROM workspace_nodes WHERE project_id = ? AND name = ?').get(project, name);
      } finally {
        db.close();
      }
    },
    async fill(label, target, text, options) {
      consume(3);
      return measure(label, 'type', async chosen => {
        await performAction(cdp, { command: 'click', target: chosen }, false);
        await performAction(cdp, { command: 'press', key: 'Meta+A' }, false);
        if (text) return performAction(cdp, { command: 'type', text });
        return performAction(cdp, { command: 'press', key: 'Backspace' });
      }, { target, ...options });
    },
    async reload() {
      consume(1);
      return measure('重载', 'reload', async () => {
        await reloadProbePage(cdp, { toy: false });
        return { settled: await settlePage(cdp) };
      });
    },
    async interruptClicks(label, first, next, delay) {
      consume(2);
      // 第二个控件的位置在第一步前取得，让两次点击之间没有稳定帧等待。
      const nextPoint = await locateTarget(cdp, next);
      let elapsed;
      await measure(label, 'interrupt', async chosen => {
        await clickPoint(cdp, await locateTarget(cdp, chosen));
        const released = performance.now();
        if (delay) await sleep(delay);
        elapsed = Math.round(performance.now() - released);
        await clickPoint(cdp, nextPoint);
        return { settled: await settlePage(cdp) };
      }, { target: first, quiet: 100 });
      return elapsed;
    },
    projectExpanded(target) {
      return evaluate(cdp, `Boolean(document.querySelector(${JSON.stringify(target.selector)})?.parentElement
        .querySelector('.project-collapse')?.getClientRects().length)`);
    },
    compare(rule, label, before, after, ignoredText) {
      const differences = compareExplorerScenes(before, after, pilot, ignoredText);
      comparisons.push({ rule, label, outcome: differences.length ? 'finding' : 'pass', differences });
    },
    check(rule, label, passed, details) {
      comparisons.push({ rule, label, outcome: passed ? 'pass' : 'finding', details });
    },
    verify(result, passed) {
      if (passed && !result.finding) coverage.exercise(result.direct, { verified: true });
    },
  };
}
