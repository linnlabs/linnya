/** 确认生产 Preload 在隔离世界中能区分用户输入、脚本点击和同一次激活期间的后台任务。 */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');

async function runWindow({ BrowserWindow, ipcMain, app }) {
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: path.join(root, 'dist/main/preload.js'), contextIsolation: true, nodeIntegration: false,
  } });
  win.webContents.on('preload-error', (_event, _file, error) => console.error(error));
  win.webContents.on('console-message', details => { if (details.level === 'error') console.error(details.message); });
  let revocations = 0;
  ipcMain.handle('plugins:record-claim-revocation', (_event, { target }) => {
    assert.deepEqual(target, { projectId: 'p', id: 'r', expectedRevision: 2 });
    revocations++;
    return { success: true };
  });
  let begins = 0;
  const answers = [];
  ipcMain.handle('plugins:generation-begin', () => {
    begins++;
    return { stage: 'confirm', id: randomUUID(), prompt: {
      projectName: 'Project', pluginName: 'Fixture', kind: 'text', itemCount: 1, imageCount: 0,
    } };
  });
  ipcMain.handle('plugins:generation-decide', (_event, reply) => {
    answers.push(reply.answer);
    return { stage: 'result', value: { success: true, data: 'finished' } };
  });
  try {
    const fixture = path.join(app.getPath('userData'), 'generation.html');
    fs.writeFileSync(fixture, '<button id="start">Start</button><button id="approve">Approve</button><button id="revoke">Revoke</button>');
    await win.loadFile(fixture);
    const page = async code => {
      try { return await win.webContents.executeJavaScript(code); }
      catch (error) { throw new Error(`Renderer evaluation failed at ${code.trim().split('\n')[0]}`, { cause: error }); }
    };
    await page(`
      const invoke = () => window.electronAPI.invokePluginGeneration('fixture', 'generate', {});
      let request, background, verification;
      let ready;
      const presented = new Promise(resolve => { ready = resolve; });
      window.electronAPI.installGenerationConfirmation((_summary, verify) => new Promise(resolve => {
        approve.onclick = () => {
          verification = verify();
          if (verification) resolve({ modelId: 'chosen' });
        };
        ready();
      }));
      start.onclick = () => {
        request = invoke();
        background = new Promise(resolve => setTimeout(() => resolve(invoke()), 0));
      };
      const revokeClaim = () => window.electronAPI.invokePluginClaimRevocation('fixture', 'review', { projectId: 'p', id: 'r', expectedRevision: 2 }, {});
      let revokeResult, deferredRevoke;
      revoke.onclick = () => {
        revokeResult = revokeClaim();
        deferredRevoke = new Promise(resolve => setTimeout(() => resolve(revokeClaim()), 0));
      };
      revoke.click();
      start.click();
    `);
    assert.equal((await page('request')).error, 'user_interface_required');
    win.webContents.debugger.attach();
    async function click(id) {
      const { x, y } = await page(`(() => { const rect = document.getElementById('${id}').getBoundingClientRect(); return { x: rect.x+3, y: rect.y+3 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, button: 'left', x, y, clickCount: 1 });
      }
    }
    assert.equal((await page('revokeResult')).error, 'user_interface_required');
    assert.equal(revocations, 0);
    await click('revoke');
    assert.deepEqual(await page('revokeResult'), { success: true });
    assert.equal((await page('deferredRevoke')).error, 'user_interface_required');
    assert.equal(revocations, 1);
    await click('start');
    await page('presented');
    assert.equal((await page('background')).error, 'user_interface_required');
    assert.equal(await page('approve.click(); verification'), false);
    assert.equal(answers.length, 0);
    await click('approve');
    assert.deepEqual(await page('request'), { success: true, data: 'finished' });
    assert.equal(begins, 1);
    assert.deepEqual(answers, [{ modelId: 'chosen' }]);
    console.log('Electron confirmed one user request and rejected background input');
  } finally { win.destroy(); }
}

if (process.versions.electron) {
  const electron = require('electron');
  electron.app.whenReady().then(() => runWindow(electron)).then(() => electron.app.quit(), error => {
    console.error(error);
    electron.app.exit(1);
  });
} else {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'plugin-user-gesture-'));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    execFileSync(require('electron'), [`--user-data-dir=${profile}`, __filename], { env, timeout: 25000, stdio: 'inherit' });
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}
