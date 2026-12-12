'use strict';

const { appendFileSync } = require('node:fs');

module.exports = function interceptDesktopEffects(electron, journal) {
  const { BrowserWindow, dialog, Menu, shell, systemPreferences } = electron;
  appendFileSync(journal, '', { mode: 0o600 });

  function intercept(target, owner, method, result) {
    target[method] = (...args) => {
      // BrowserWindow 是原生对象。只保留窗口编号，就能区分有父窗口和无父窗口的重载。
      const line = JSON.stringify({
        pid: process.pid, at: new Date().toISOString(), method: `${owner}.${method}`, args,
      }, (_key, value) => value instanceof BrowserWindow ? { windowId: value.id } : value);
      appendFileSync(journal, line + '\n');
      return result(args);
    };
  }

  intercept(shell, 'shell', 'openExternal', async () => {});
  intercept(shell, 'shell', 'showItemInFolder', () => {});
  intercept(shell, 'shell', 'openPath', async () => '');
  intercept(dialog, 'dialog', 'showOpenDialog', async () => ({ canceled: true, filePaths: [] }));
  intercept(dialog, 'dialog', 'showSaveDialog', async () => ({ canceled: true }));
  // 启动失败框的默认按钮是重启，必须返回取消按钮（退出），避免探针无限重启。
  intercept(dialog, 'dialog', 'showMessageBox', async args => ({
    response: args.at(-1).cancelId, checkboxChecked: false,
  }));
  intercept(dialog, 'dialog', 'showErrorBox', () => {});
  intercept(Menu.prototype, 'Menu', 'popup', () => {});
  if (process.platform === 'darwin') {
    intercept(systemPreferences, 'systemPreferences', 'askForMediaAccess', async () => false);
  }
};
