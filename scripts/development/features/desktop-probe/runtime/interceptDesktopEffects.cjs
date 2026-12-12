'use strict';

const { appendFileSync } = require('node:fs');

module.exports = function interceptDesktopEffects(electron, journal) {
  const { BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, shell, systemPreferences } = electron;
  appendFileSync(journal, '', { mode: 0o600 });

  function record(method, args) {
    // BrowserWindow 是原生对象。只保留窗口编号，就能区分有父窗口和无父窗口的重载。
    const line = JSON.stringify({
      pid: process.pid, at: new Date().toISOString(), method, args,
    }, (_key, value) => value instanceof BrowserWindow ? { windowId: value.id } : value);
    appendFileSync(journal, line + '\n');
  }

  function intercept(target, owner, method, result) {
    target[method] = (...args) => {
      record(`${owner}.${method}`, args);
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
  Notification.prototype.show = function show() {
    // 交回通知对象的生命周期引用，同时跳过操作系统，也不把正文带进证据。
    record('Notification.show', []);
    this.emit('close');
  };
  clipboard.writeText = () => record('clipboard.writeText', []);
  const clipboardOperations = new Set(['write', 'writeText', 'copy', 'cut', 'paste']);
  ipcMain.on('linnya-probe:clipboard-effect', (_event, operation) => {
    if (clipboardOperations.has(operation)) record(`renderer.clipboard.${operation}`, []);
  });
  if (process.platform === 'darwin') {
    intercept(systemPreferences, 'systemPreferences', 'askForMediaAccess', async () => false);
  }
};
