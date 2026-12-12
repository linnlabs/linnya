import assert from 'node:assert/strict';
import {
  WINDOW_FIRST_PAINT_READY_CHANNEL, WINDOW_LOCALE_SYNC_CHANNEL,
} from '../../../../../src/shared/app-lifecycle/definitions/mainWindowPresentation.ts';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { acceptance } from './probeAcceptance.mjs';

const test = acceptance(`renderer-recovery-${process.pid}`);
const { run, probe } = test;
const main = async expression => (await run('eval', '--main', expression)).value;
const timeline = () => main('globalThis.__probeRecovery.events');
const waitForPaints = count => waitFor(async () => {
  const paints = (await timeline()).filter(event => event.name === 'first-paint');
  return paints.length >= count && paints.at(-1);
}, `第 ${count} 次恢复首帧`);
const waitForMessageBox = cursor => waitFor(async () => {
  const { entries } = await run('effects', '--since', String(cursor));
  return entries.find(entry => entry.method === 'dialog.showMessageBox');
}, '恢复对话框');

// 通过真实 preload 同步文案语言，等待 Main 收到后再触发下一轮。
const syncChinese = () => main(`(() => {
  const { contents } = globalThis.__probeRecovery;
  return Promise.all([
    new Promise(resolve => contents.ipc.once(${JSON.stringify(WINDOW_LOCALE_SYNC_CHANNEL)}, (_event, locale) => resolve(locale))),
    contents.executeJavaScript('window.electronAPI.syncWindowLocale("zh-CN")'),
  ]).then(([locale]) => locale);
})()`);

let evidence;
try {
  const up = await run('up', '--message-boxes', 'manual');
  assert.equal(up.options.window, 'hidden');
  assert.equal(up.options.explore, undefined);
  const initial = await main(`(() => {
    const { BrowserWindow } = require('electron');
    const window = BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL().startsWith(${JSON.stringify(up.viteUrl)}));
    const contents = window.webContents;
    const events = [];
    const start = performance.now();
    const sample = (name, details = {}) => {
      const entry = { name, afterMs: Math.round(performance.now() - start), windowId: window.id,
        contentsId: contents.id, visible: window.isVisible(), rendererPid: contents.getOSProcessId(),
        crashed: contents.isCrashed(), ...details };
      events.push(entry);
      return entry;
    };
    window.on('show', () => sample('show'));
    window.on('hide', () => sample('hide'));
    contents.on('render-process-gone', (_event, details) => sample('renderer-gone', details));
    contents.on('did-start-loading', () => sample('start-loading'));
    contents.ipc.on(${JSON.stringify(WINDOW_FIRST_PAINT_READY_CHANNEL)}, () => sample('first-paint'));
    const timer = setInterval(() => { if (window.isVisible()) sample('visible-sample'); }, 20);
    globalThis.__probeRecovery = { window, contents, events, sample, timer };
    return sample('initial');
  })()`);
  assert.equal(initial.visible, false);
  const { cursor } = await run('effects');
  const crash = () => main(`(() => {
    const { contents, sample } = globalThis.__probeRecovery;
    sample('crash-requested');
    contents.forcefullyCrashRenderer();
    return true;
  })()`);

  await crash();
  const automaticPaint = await waitForPaints(1);
  assert.notEqual(automaticPaint.rendererPid, initial.rendererPid);
  assert.equal((await run('effects', '--since', String(cursor))).entries.length, 0);
  assert.equal(await syncChinese(), 'zh-CN');

  await crash();
  const repeated = await waitForMessageBox(cursor);
  assert.equal(repeated.manual, true);
  assert.deepEqual(repeated.args[0], { windowId: initial.windowId });
  const options = repeated.args[1];
  assert.equal(options.type, 'warning');
  assert.equal(options.message, 'Linnya 窗口在短时间内多次出错');
  assert.match(options.detail, /已暂停自动重新加载/);
  assert.deepEqual(options.buttons, ['重新加载', '退出']);
  assert.equal(options.hasSignal, true);
  const pending = await main('globalThis.__probeRecovery.sample("awaiting-crash-answer")');
  assert.equal(pending.crashed, true);
  assert.equal(pending.visible, false);
  assert.equal((await run('effects', '--since', String(repeated.seq))).entries.length, 0);
  const reloadButton = options.buttons.indexOf('重新加载');
  await run('reply-message-box', repeated.id, String(reloadButton));
  const manualPaint = await waitForPaints(2);
  assert.notEqual(manualPaint.rendererPid, automaticPaint.rendererPid);
  assert.equal(manualPaint.crashed, false);
  assert.equal(await syncChinese(), 'zh-CN');

  // 模拟窗口无响应和恢复事件，走 Main 定时提示及 AbortSignal 撤回的真实链路。
  const beforeHung = await run('effects');
  const answered = beforeHung.entries.find(entry => entry.id === repeated.id && entry.outcome === 'answered');
  assert.equal(answered?.response, reloadButton);
  await main('globalThis.__probeRecovery.window.emit("unresponsive")');
  const hung = await waitForMessageBox(beforeHung.cursor);
  assert.equal(hung.manual, true);
  assert.equal(hung.args[1].message, 'Linnya 窗口没有响应');
  assert.equal(hung.args[1].hasSignal, true);
  await main('globalThis.__probeRecovery.sample("awaiting-hung-answer")');
  await main('globalThis.__probeRecovery.window.emit("responsive")');
  const effects = await run('effects', '--since', String(cursor));
  const withdrawn = effects.entries.find(entry => entry.id === hung.id && entry.outcome === 'aborted');
  assert.equal(withdrawn?.response, hung.args[1].cancelId);
  const lateReply = await probe('reply-message-box', hung.id, '1');
  assert.equal(lateReply.error?.code, 'USAGE');
  const final = await main(`(() => {
    const { timer, sample } = globalThis.__probeRecovery;
    clearInterval(timer);
    return sample('withdrawn');
  })()`);
  assert.equal(final.rendererPid, manualPaint.rendererPid);
  const events = await timeline();
  assert.equal(events.filter(event => event.name === 'first-paint').length, 2);
  assert.equal(events.filter(event => event.name === 'renderer-gone').length, 2);
  for (const event of events) {
    assert.equal(event.windowId, initial.windowId);
    assert.equal(event.contentsId, initial.contentsId);
    assert.equal(event.visible, false, JSON.stringify(event));
    assert.notEqual(event.name, 'show', JSON.stringify(event));
  }
  evidence = { events, effects: effects.entries, reloadButton, lateReply: lateReply.error.code };
} finally {
  const stopped = await test.finish({ clean: Boolean(evidence) });
  if (evidence) process.stdout.write(`${JSON.stringify({ ...evidence, stopped }, null, 2)}\n`);
}
