import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { ProbeError } from '../definitions/probeContract.mjs';
import { createCoverageLedger } from '../functions/probeCoverage.mjs';
import { compareExplorerScenes, judgeExplorerAction, sceneFingerprint } from '../functions/probeExplorerRules.mjs';
import { evaluate, waitFor } from '../infrastructure/cdpClient.mjs';
import { observeExplorerScene } from '../infrastructure/explorerObservation.mjs';
import { readProbeEffects } from '../infrastructure/probeEffectJournal.mjs';
import { clickPoint, performAction } from './probeActions.mjs';
import { discoverProbeEntries } from './probeDiscovery.mjs';
import { capturePage, probeLogs } from './probeObservation.mjs';
import { locateTarget, reloadProbePage, resolveTarget, settlePage } from './probePage.mjs';

const geometryScopes = {
  sidebar: 'aside,[role="complementary"]',
  overview: '.project-overview',
  settings: '.settings-modal-overlay',
};

export async function createProbeExplorerRun({ cdp, session, pilot, inventory, maxActions }) {
  const coverage = createCoverageLedger(inventory, pilot);
  const actions = [];
  const frames = [];
  const comparisons = [];
  const checkpoints = [];
  const visibleNames = new Set();
  let network = 0;
  let used = 0;
  await cdp.send('Network.enable');
  cdp.onEvent(({ method }) => { if (method === 'Network.requestWillBeSent') network++; });

  async function scene(options = {}) {
    const observed = await observeExplorerScene(cdp, options.within, geometryScopes[pilot]);
    const scan = await discoverProbeEntries(cdp, options);
    for (const entry of [...scan.entries, ...scan.hovers.flatMap(hover => hover.revealed)]) {
      coverage.see(entry);
      if (entry.visible && !entry.disabled && entry.inView && (entry.listeners.length || entry.nativeControl) && entry.name) {
        visibleNames.add(entry.name);
      }
    }
    for (const file of observed.loadedFiles) coverage.componentLoaded(file);
    return { ...observed, ...scan };
  }

  async function photo(label) {
    if (frames.length >= 12) return;
    frames.push({ ...await capturePage(cdp, { settle: false }), label });
  }

  async function checkpoint(label, options) {
    const state = await scene(options);
    checkpoints.push({ label, ...sceneFingerprint(state, pilot) });
    await photo(label);
    return state;
  }

  function consume(count) {
    if (used + count > maxActions) throw new ProbeError('ACTION_BUDGET', '试点达到最大动作数');
    used += count;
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
      const node = document.querySelector(${JSON.stringify(target.selector)});
      return node ? ${JSON.stringify(before.entries.map(entry => entry.selector))}.findIndex(selector =>
        node === document.querySelector(selector)) : -1;
    })()`);
    return before.entries[index] ?? null;
  }

  async function measure(label, command, execute, { target, verify, closing = false, quiet = 150 } = {}) {
    const before = await scene();
    const candidate = await targetEntry(before, target);
    const ids = candidate ? coverage.see(candidate) : [];
    if (candidate?.disabled) {
      coverage.exercise(ids, { blocked: 'disabled-in-dom' });
      actions.push({ label, ids, outcome: 'blocked-by-precondition', reason: 'disabled-in-dom' });
      return { before, after: before, ids, blocked: true };
    }
    const cursor = readProbeEffects(session).cursor;
    const logCursor = probeLogs(session, { limit: '1' }).cursor;
    const startRequests = network;
    let result;
    try {
      result = await execute(candidate ? { selector: candidate.selector } : target);
    } catch (error) {
      coverage.exercise(ids, { blocked: error.code ?? 'action-error' });
      actions.push({ label, ids, outcome: 'finding', failure: error.message,
        rules: [{ rule: 'errors', outcome: 'finding', errors: [error.message] }] });
      throw error;
    }
    if (quiet) await sleep(quiet);
    let after = await scene();
    if (after.pending) {
      for (let step = 0; step < 4 && after.pending; step++) {
        await sleep(300);
        after = await scene();
      }
    }
    const effects = readProbeEffects(session, cursor).entries;
    const errors = probeLogs(session, { since: String(logCursor), level: 'error', limit: '25' }).entries
      .filter(entry => entry.seq > logCursor);
    const rules = judgeExplorerAction(before, after, {
      scope: pilot, settled: result.settled, effects, errors, network: network - startRequests,
      click: command === 'click', closing,
    });
    if (verify) {
      const passed = await verify(before, after);
      rules.push({ rule: 'business-assertion', outcome: passed ? 'pass' : 'finding' });
    }
    const finding = rules.some(rule => rule.outcome === 'finding');
    coverage.exercise(ids, { verified: Boolean(verify), blocked: finding ? 'action-requires-confirmation' : undefined });
    actions.push({ label, ids, outcome: finding ? 'finding' : 'pass', rules, effects, network: network - startRequests });
    if (finding) await photo(label);
    return { before, after, ids, finding };
  }

  const action = (label, command, target, extra = {}) => {
    consume(1);
    return measure(label, command, chosen => performAction(cdp, { command, target: chosen, isolatedClipboard: true, ...extra }),
      { target, verify: extra.verify, closing: extra.closing });
  };
  return {
    scene, checkpoint, coverage, actions, frames, comparisons, checkpoints, visibleNames,
    action,
    match: (expression, description) => waitFor(() => evaluate(cdp, expression), description, 3500),
    async reveal(target) {
      // 某些表单底部按钮位于视口坐标内，但仍然被模态框的内部滚动区裁掉。
      const objectId = await resolveTarget(cdp, target);
      await cdp.send('DOM.scrollIntoViewIfNeeded', { objectId });
      await settlePage(cdp);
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
        return db.prepare('SELECT id, deleted_at FROM workspace_nodes WHERE project_id = ? AND name = ?').get(project, name);
      } finally {
        db.close();
      }
    },
    async fill(label, target, text) {
      consume(3);
      return measure(label, 'type', async chosen => {
        await performAction(cdp, { command: 'click', target: chosen }, false);
        await performAction(cdp, { command: 'press', key: 'Meta+A' }, false);
        if (text) return performAction(cdp, { command: 'type', text });
        return performAction(cdp, { command: 'press', key: 'Backspace' });
      }, { target });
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
      if (passed && !result.finding) coverage.exercise(result.ids, { verified: true });
    },
    block(entry, reason) { coverage.exercise(coverage.see(entry), { blocked: reason }); },
    get actionCount() { return used; },
  };
}
