import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, utimesSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { observeExplorerScene } from '../infrastructure/explorerObservation.mjs';
import { connectProbePage } from '../orchestration/probeClient.mjs';
import { instanceRoot, readOptional, readSession } from '../infrastructure/instanceStore.mjs';
import { sameProcess, signalOwner } from '../infrastructure/processTree.mjs';
import { verifyWindowRecording } from './recording.acceptance.mjs';
import { acceptance } from './probeAcceptance.mjs';

const name = `toy-${process.pid}`;
const root = instanceRoot(name);
const test = acceptance(name);
const { run, probe } = test;
let result;
try {
  // 旧版留下的无主锁目录也应当能直接接管。
  const ownerFile = join(`${root}.lock`, 'owner.json');
  mkdirSync(`${root}.lock`, { recursive: true });
  const up = await run('up', '--window', 'hidden', '--entry', 'toy', '--size', '960x640');
  assert.ok(readSession(root).processes.some(entry => entry.pid === up.electron.pid));
  assert.ok(!Object.hasOwn(up, 'processes'));
  const messageBox = await run('eval', '--main', `(async () => {
    const { BrowserWindow, dialog } = require('electron');
    const [window] = BrowserWindow.getAllWindows();
    const result = await dialog.showMessageBox(window, {
      type: 'info', title: 'Probe fixture', message: 'Hidden message box', buttons: ['OK', 'Cancel'], cancelId: 1,
    });
    return { ...result, visible: window.isVisible() };
  })()`);
  assert.deepEqual(messageBox.value, { response: 1, checkboxChecked: false, visible: false });
  const defaultEffects = await run('effects');
  assert.deepEqual(defaultEffects.entries.map(entry => entry.method), ['dialog.showMessageBox', 'dialog.showMessageBox.result']);
  assert.equal(defaultEffects.entries[1].outcome, 'canceled');
  const store = new URL('../infrastructure/instanceStore.mjs', import.meta.url);
  const holder = spawn(process.execPath, ['--input-type=module', '-e',
    `import { withLifecycleLock } from ${JSON.stringify(store.href)};
    await withLifecycleLock(process.argv[1], () => new Promise(() => setInterval(() => {}, 1000)));`,
    root], { stdio: 'ignore' });
  const holderExit = once(holder, 'exit');
  try {
    const owner = await waitFor(() => JSON.parse(readOptional(ownerFile) ?? 'null'), '生命周期锁', 2000);
    assert.equal(owner.pid, holder.pid);
    assert.ok(owner.startedAt);
    assert.equal((await probe('stop')).error?.code, 'BUSY');
  } finally {
    holder.kill('SIGKILL');
    await holderExit;
  }
  assert.ok(existsSync(ownerFile), 'SIGKILL 后应留下用于验证接管的身份记录');
  const reused = await run('up');
  assert.ok(!existsSync(ownerFile));
  assert.equal(reused.supervisor.pid, up.supervisor.pid);
  assert.equal(reused.reused, true);
  assert.ok(reused.ms < 500, 'warm up 超过 500ms');
  const snapshot = await run('snapshot', '--json');
  const button = snapshot.entries.find(entry => entry.name === '检查点击');
  assert.equal(snapshot.page.width, 960);
  assert.equal(snapshot.page.height, 640);
  await run('click', button.ref);
  assert.equal((await run('eval', 'document.querySelector("#status").textContent')).value, 'true');
  await run('dblclick', button.ref);
  await run('wait', '--text', 'double');
  await run('type', '中文输入', '#input');
  await run('press', 'Enter');
  await run('wait', '--text', 'enter:中文输入');
  await run('press', 'Meta+A');
  const selection = await run('eval', '(() => { const input = document.querySelector("#input"); return [input.selectionStart, input.selectionEnd]; })()');
  assert.deepEqual(selection.value, [0, '中文输入'.length]);
  const inputValue = () => run('eval', 'document.querySelector("#input").value').then(result => result.value);
  await run('type', '替换');
  assert.equal(await inputValue(), '替换');
  await run('press', 'Meta+Z');
  assert.equal(await inputValue(), '中文输入');
  await run('press', 'Shift+Meta+Z');
  assert.equal(await inputValue(), '替换');
  await run('hover', '#hover');
  assert.equal((await run('eval', 'getComputedStyle(document.querySelector("#hover")).color')).value, 'rgb(255, 0, 0)');
  await run('scroll', '#scrollbox', '--dy', '170');
  await run('wait', '--expr', 'document.querySelector("#scrollbox").scrollTop > 100');
  const sample = 'document.querySelector("#handle").getBoundingClientRect().left';
  const drag = await run('drag', '#handle', '--by', '80,0', '--steps', '8', '--sample', sample, '--expect-follow', 'x');
  assert.equal(drag.samples.length, 8);
  const bad = await probe('drag', '#handle', '--by', '30,0', '--steps', '3', '--sample', '0', '--expect-follow', 'x');
  assert.equal(bad.error.code, 'FOLLOW_MISMATCH');
  const shot = await run('shot');
  assert.deepEqual(shot.artifacts.map(item => [item.width, item.height]), [[960, 640]]);
  // 取夹具纯色块中心，直接核对 PNG 存储的通道。按显示器 ICC 解码会掩盖合成时的色彩转换。
  const { value: swatch } = await run('eval', `(() => {
    const block = document.querySelector('#animated');
    const { x, y, width, height } = block.getBoundingClientRect();
    return { left: Math.floor(x + width / 2), top: Math.floor(y + height / 2), color: getComputedStyle(block).backgroundColor };
  })()`);
  const pixel = await sharp(shot.artifacts[0].path, { ignoreIcc: true })
    .extract({ left: swatch.left, top: swatch.top, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.equal(`rgb(${pixel.join(', ')})`, swatch.color, '截图应保留夹具的 sRGB 原色');
  const clipped = await run('shot', '--clip', '0,0,150,100', '--jpeg');
  assert.deepEqual(clipped.artifacts.map(item => [item.width, item.height]), [[150, 100]]);
  const early = await run('logs', '--level', 'error');
  assert.ok(early.entries.some(entry => entry.text.includes('probe fixture startup error')));
  const curve = await run('record', 'curve', '--target', '#animated', '--props', 'width', '--duration', '650', '--', 'click', '#animate');
  assert.ok(curve.metrics.width.monotonic);
  assert.ok(Math.abs(curve.metrics.width.durationMs - 400) <= 20, JSON.stringify(curve.metrics));
  const frames = await run('record', 'frames', '--target', '#animated', '--at', '0,100,100,350', '--', 'click', '#animate');
  assert.equal(frames.frames[1].sha256, frames.frames[2].sha256, '同一时刻定格必须确定');
  assert.notEqual(frames.frames[0].sha256, frames.frames[3].sha256);
  const recording = await verifyWindowRecording(up,name,run);
  await run('reload');
  assert.equal((await probe('click', button.ref)).error?.code, 'STALE_REF');
  await run('eval', "localStorage.setItem('restart-test','kept')");
  const retainedFile = join(root, 'workspace', 'retained.txt');
  mkdirSync(join(root, 'workspace'), { recursive: true });
  writeFileSync(retainedFile, 'existing isolated data');
  assert.equal((await probe('discover')).error?.code, 'NOT_EXPLORING');
  const restarted = await run('restart', '--window', 'hidden', '--explore');
  assert.equal(readFileSync(retainedFile, 'utf8'), 'existing isolated data');
  assert.notEqual(restarted.supervisor.pid, up.supervisor.pid);
  assert.equal((await run('eval', "localStorage.getItem('restart-test')")).value, 'kept');
  assert.equal((await run('eval', '--main', 'require("node:os").homedir()')).value, join(root, 'home'));
  await run('type', 'Synthetic clipboard', '#input');
  await run('press', 'Meta+A');
  await run('press', 'Meta+C');
  assert.equal((await run('eval', 'navigator.clipboard.readText()')).value, 'Synthetic clipboard');
  await run('press', 'Meta+X');
  assert.equal(await inputValue(), '');
  await run('press', 'Meta+V');
  await run('wait', '--expr', 'document.querySelector("#input").value === "Synthetic clipboard"');
  await run('eval', 'navigator.clipboard.writeText("Synthetic API text")');
  await run('eval', '--main', 'new (require("electron").Notification)({title:"Probe fixture"}).show()');
  const isolatedEffects = await run('effects', '--since', String(defaultEffects.cursor));
  assert.deepEqual(isolatedEffects.entries.map(entry => [entry.method, entry.args]), [
    ['renderer.clipboard.copy', []], ['renderer.clipboard.cut', []], ['renderer.clipboard.paste', []],
    ['renderer.clipboard.writeText', []], ['Notification.show', []],
  ]);
  await run('eval', `(() => {
    window.addEventListener('copy', event => {
      event.clipboardData.setData('application/x-sample', '合成块引用');
      event.preventDefault();
    }, { once: true });
    window.addEventListener('paste', event => {
      const data = event.clipboardData;
      window.pastedReference = [data.getData('application/x-sample'), data.files.length];
      event.preventDefault();
    }, { once: true });
  })()`);
  await run('press', 'Meta+C');
  await run('press', 'Meta+V');
  await run('wait', '--expr', 'Boolean(window.pastedReference)');
  assert.deepEqual((await run('eval', 'window.pastedReference')).value, ['合成块引用', 0]);
  const discovery = await run('discover', '--hover', '#hover-row');
  const verified = discovery.entries.find(entry => entry.name === '检查点击');
  assert.deepEqual(verified.sourceIds, []);
  assert.deepEqual(verified.listeners, ['click', 'dblclick']);
  const revealed = discovery.hovers[0].revealed.find(entry => entry.name === '悬停操作');
  assert.deepEqual(revealed.listeners, ['contextmenu']);
  assert.equal(revealed.role, 'button');
  // 确认层比设置先出现在 DOM，仍按浏览器命中顺序检查。再用普通遮挡验证异常没有被忽略。
  await run('eval', `(() => {
    const fixture = document.createElement('div');
    fixture.id = 'probe-geometry';
    fixture.innerHTML = '<div role="alertdialog" aria-label="确认" style="position:fixed;z-index:2000;inset:35%"></div>' +
      '<div role="dialog" aria-label="设置" style="position:fixed;z-index:1000;inset:20%"></div>' +
      '<div id="probe-cover" style="position:fixed;z-index:3000;inset:45%;display:none"></div>' +
      '<div style="position:fixed;z-index:2000;left:10px;top:10px;width:200px;height:100px;overflow:hidden">' +
      '<div role="listbox" aria-label="滚动菜单" style="height:80px;overflow:auto">' +
      '<div role="option" style="height:75px">第一项</div><div role="option" style="height:75px">第二项</div></div></div>';
    document.body.append(fixture);
  })()`);
  const { cdp } = await connectProbePage(name);
  try {
    assert.deepEqual((await observeExplorerScene(cdp, null, 'body')).geometry, []);
    await run('eval', 'document.querySelector("[aria-label=滚动菜单]").style.height = "120px"');
    assert.ok((await observeExplorerScene(cdp, null, 'body')).geometry.some(issue =>
      issue.type === 'clipped-by-ancestor' && issue.label === '滚动菜单'));
    await run('eval', 'document.querySelector("#probe-cover").style.display = "block"');
    assert.ok((await observeExplorerScene(cdp, null, 'body')).geometry.some(issue =>
      issue.type === 'covered-center' && issue.label === '确认'));
    // 先在最小窗口内看同一批控件，再放大视口。表格裁切、原生滚动和允许横移的控件要能并存。
    await run('eval', `(() => {
      const area = document.querySelector('#probe-geometry');
      area.style = 'position:fixed; inset:10px; background:white; z-index:4000';
      area.innerHTML = [
        '<div style="width:200px;overflow:auto;scrollbar-width:none"><div role="table" aria-label="文件" style="width:232px">文档</div></div>',
        '<div aria-label="面板" style="width:200px;overflow:auto"><div style="width:240px">内容</div></div>',
        '<div role="tablist" style="width:200px;overflow:auto"><div style="width:260px">标签</div></div>',
        '<div style="width:200px;overflow:auto;scroll-snap-type:x mandatory"><div style="width:260px">画廊</div></div>',
        '<div style="width:200px;overflow:auto"><div style="width:201px">舍入</div></div>',
        '<div style="width:200px;overflow:auto;display:none"><div style="width:232px">未挂出</div></div>',
        '<div style="position:absolute;top:2000px;width:200px;overflow:auto"><div style="width:232px">屏外</div></div>',
        '<div style="width:40px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">正常截断的单行文本</div>',
      ].join('');
    })()`);
    const overflow = async () => (await observeExplorerScene(cdp, null, '#probe-geometry')).geometry
      .filter(issue => issue.type === 'horizontal-overflow');
    assert.deepEqual(await overflow(), []);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 0, mobile: false });
    assert.deepEqual((await overflow()).map(issue => [issue.label, issue.clientWidth, issue.excess]), [
      ['文件', 200, 32], ['面板', 200, 40],
    ]);
    await run('eval', 'document.querySelector("[role=table]").parentElement.style.overflow = "hidden"');
    assert.ok((await overflow()).some(issue => issue.tableWidth === 232 && issue.overflowX === 'hidden'));
    await run('eval', 'document.querySelector("[role=table]").style.width = "200px"');
    assert.deepEqual((await overflow()).map(issue => issue.label), ['面板']);
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    cdp.close();
    await run('eval', 'document.querySelector("#probe-geometry").remove()');
  }
  signalOwner(restarted.supervisor, 'SIGKILL');
  await waitFor(() => !sameProcess(restarted.supervisor), '看管进程强制退出', 5000);
  assert.ok(sameProcess(restarted.electron));
  const recovered = await run('up', '--window', 'hidden', '--entry', 'toy', '--size', '960x640');
  assert.notEqual(recovered.electron.pid, restarted.electron.pid);
  assert.equal((await run('eval', "localStorage.getItem('restart-test')")).value, 'kept');
  const expired = new Date(Date.now() - 31 * 60_000);
  utimesSync(join(recovered.root, 'last-used'), expired, expired);
  await waitFor(() => readSession(recovered.root)?.stopReason === 'idle', '空闲自动关闭', 10_000);
  result = { recording, idleExit: true, orphanRecovered: true, staleLockRecovered: true, readyMs: up.readyMs, reuseMs: reused.ms, drag: drag.samples, curve: curve.metrics, frames: frames.frames };
} catch (error) {
  console.error(error);
  throw error;
} finally {
  const exit = await test.finish({ clean: Boolean(result) });
  if (result) console.log(JSON.stringify({ ok: true, ...result, ...exit }));
}
