'use strict';

const { appendFileSync } = require('node:fs');
const interceptMessageBoxes = require('./interceptMessageBoxes.cjs');

module.exports = function interceptDesktopEffects(electron, journal, { explore, messageBoxes }) {
  const { BrowserWindow, clipboard, dialog, ipcMain, Notification, shell, systemPreferences } = electron;
  appendFileSync(journal, '', { mode: 0o600 });

  function record(method, args, details) {
    // BrowserWindow 是原生对象。只保留窗口编号，就能区分有父窗口和无父窗口的重载。
    const line = JSON.stringify({
      pid: process.pid, at: new Date().toISOString(), method, args, ...details,
    }, (_key, value) => value instanceof BrowserWindow ? { windowId: value.id } : value);
    appendFileSync(journal, line + '\n');
  }

  const replyToMessageBox = interceptMessageBoxes(dialog, record, messageBoxes);
  if (!explore) return replyToMessageBox;

  function intercept(target, owner, method, result) {
    target[method] = (...args) => {
      record(`${owner}.${method}`, args);
      return result(args);
    };
  }

  // 网页生成的 blob 下载不经过系统保存对话框。只记录下载意图，避免写进用户的下载目录。
  electron.app.on('session-created', session => {
    session.on('will-download', event => {
      event.preventDefault();
      record('session.will-download', []);
    });
  });
  intercept(shell, 'shell', 'openExternal', async () => {});
  intercept(shell, 'shell', 'showItemInFolder', () => {});
  intercept(shell, 'shell', 'openPath', async () => '');
  intercept(dialog, 'dialog', 'showOpenDialog', async () => ({ canceled: true, filePaths: [] }));
  intercept(dialog, 'dialog', 'showSaveDialog', async () => ({ canceled: true }));
  intercept(dialog, 'dialog', 'showErrorBox', () => {});
  Notification.prototype.show = function show() {
    // 交回通知对象的生命周期引用，同时跳过操作系统，也不把正文带进证据。
    record('Notification.show', []);
    this.emit('close');
  };
  // 与 Electron 的合同一致返回 Promise：产品代码会等写入完成。
  clipboard.writeText = async () => record('clipboard.writeText', []);
  const clipboardOperations = new Set(['write', 'writeText', 'copy', 'cut', 'paste']);
  ipcMain.on('linnya-probe:clipboard-effect', (_event, operation) => {
    if (clipboardOperations.has(operation)) record(`renderer.clipboard.${operation}`, []);
  });
  if (process.platform === 'darwin') {
    intercept(systemPreferences, 'systemPreferences', 'askForMediaAccess', async () => false);
  }
  return replyToMessageBox;
};
