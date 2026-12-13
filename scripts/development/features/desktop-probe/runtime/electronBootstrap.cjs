'use strict';

// 只给本次启动的主进程注入。Electron 子进程会继承 -r。
if (process.type === 'browser') {
  const Module = require('node:module');
  const electron = require('electron');
  const { app, BrowserWindow } = electron;
  // 在加载 Main 之前装好，启动失败和系统授权也可能在第一张页面出现之前触发。
  const effectsJournal = process.env.LINNYA_PROBE_EFFECTS_JOURNAL;
  const explore = process.env.LINNYA_PROBE_EXPLORE === '1';
  if (effectsJournal) {
    globalThis.__linnyaProbeReplyToMessageBox = require('./interceptDesktopEffects.cjs')(electron, effectsJournal, {
      explore, messageBoxes: process.env.LINNYA_PROBE_MESSAGE_BOXES,
    });
  }
  if (explore) {
    const { join } = require('node:path');
    app.setPath('home', process.env.HOME);
    // Frame preload 比产品脚本先执行，重载也会重新装隔离；Main 会话隔离覆盖隐藏 Worker。
    app.on('session-created', session => {
      session.registerPreloadScript({ type: 'frame', filePath: join(__dirname, 'explorationListeners.cjs') });
      session.registerPreloadScript({ type: 'frame', filePath: join(__dirname, 'explorationClipboard.cjs') });
    });
  }
  const mode = process.env.LINNYA_PROBE_WINDOW;
  const hidden = mode !== 'visible';
  const width = Number(process.env.LINNYA_PROBE_WIDTH);
  const height = Number(process.env.LINNYA_PROBE_HEIGHT);

  if (hidden) {
    // 核对进程树的验收需要 LaunchServices 保留标准程序身份，隐藏窗口仍由下方统一处理。
    if (process.env.LINNYA_PROBE_KEEP_APP_IDENTITY !== '1') app.setActivationPolicy('accessory');
    app.focus = () => {};
    BrowserWindow.prototype.show = function show() {
      if (mode === 'inactive') this.showInactive();
    };
    BrowserWindow.prototype.focus = () => {};
    BrowserWindow.prototype.moveTop = () => {};
  }

  const MAIN_WINDOW_ROLE_ARGUMENT = '--linnya-window-role=main';

  // 必须拦截构造时的 show。保留原构造器身份，让 getAllWindows() 仍能发现窗口。
  const ProbeWindow = new Proxy(BrowserWindow, {
    construct(target, [options = {}, ...rest], newTarget) {
      const additionalArgs = Array.isArray(options?.webPreferences?.additionalArguments)
        ? options.webPreferences.additionalArguments
        : [];
      const isMainWindowRole = additionalArgs.includes(MAIN_WINDOW_ROLE_ARGUMENT);
      // 主窗口为消除首帧白屏改用 show: false 创建，不能再仅凭 options.show !== false 识别主窗口；
      // 玩具验收窗口没有产品角色标记，沿用 options.show !== false 识别。
      const wantsShow = isMainWindowRole || options.show !== false;
      const size = wantsShow ? { width, height, useContentSize: true } : {};
      // JS 定时器持续运行并不保证隐藏窗口继续交换合成帧。只让探针主窗口保持绘制，
      // 避免空闲后首次抓图等待重新提交画面。插件 Worker 保留自己的设置。
      const background = hidden && wantsShow
        ? { webPreferences: { ...options.webPreferences, backgroundThrottling: false } }
        : {};
      const win = Reflect.construct(target, [
        { ...options, ...size, ...background, ...(hidden ? { show: false } : {}) },
        ...rest,
      ], newTarget === ProbeWindow ? target : newTarget);
      if (hidden && wantsShow) {
        // Tooltip 从主进程订阅窗口焦点。只模拟通知，保持系统前台窗口不变。
        win.isFocused = () => !win.isDestroyed();
        win.webContents.on('did-finish-load', () => win.emit('focus'));
      }
      // 立即显示的窗口（如玩具验收窗口）直接在构造后以非激活态呈现；
      // 延迟至首帧揭示的主窗口等产品调用 win.show() 时，再由上面覆写的 prototype.show 转为 showInactive()。
      if (wantsShow && options.show !== false && mode === 'inactive') win.showInactive();
      console.log(`[probe-bootstrap] window intercepted mode=${mode} wantsShow=${wantsShow}`);
      return win;
    },
  });
  const patched = new Proxy(electron, {
    get(target, key, receiver) {
      return key === 'BrowserWindow' ? ProbeWindow : Reflect.get(target, key, receiver);
    },
  });
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    return request === 'electron' ? patched : originalLoad.call(this, request, parent, isMain);
  };
  // 探针用 SIGINT 结束 Desktop。Electron 默认直接退出，Chromium 来不及把 localStorage 等写盘，
  // 重启后界面偏好与视口记忆就会丢失。改为先写盘再走 app.quit()，与用户正常退出同一条路径。
  process.once('SIGINT', () => {
    const sessions = new Set(electron.webContents.getAllWebContents().map(contents => contents.session));
    if (electron.session.defaultSession) sessions.add(electron.session.defaultSession);
    for (const session of sessions) session.flushStorageData();
    app.quit();
  });
  console.log(`[probe-bootstrap] ok mode=${mode}`);
}
