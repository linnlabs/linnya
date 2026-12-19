/**
 * @file src/electron-main/window-manager.ts
 * @description 负责创建和管理浏览器窗口。
 */

import { app, BrowserWindow, dialog, Menu, ipcMain, nativeTheme } from 'electron';
import type { BrowserWindowConstructorOptions, IpcMainEvent, MessageBoxOptions } from 'electron';
import type {
  MainWindowCloseConfiguration, MainWindowCloseIntent, MainWindowCloseLifecycle,
  MainWindowCloseLifecyclePorts, MainWindowCloseOutcome,
} from './app-lifecycle/definitions/mainWindowCloseLifecycle';
import type { WindowCloseDecisionHost } from './app-lifecycle/definitions/windowCloseDecisionHost';
import type { WindowClosePreparationHost } from './app-lifecycle/definitions/windowClosePreparationHost';
import { HTML_CANVAS_BLINK_FEATURES } from './desktop-capabilities/html-canvas/definitions/htmlCanvasWindowPreferences.js';
import { randomUUID } from 'node:crypto';
import path from 'path';
import { developmentRecording } from '../shared/development-recording/definitions/recordingControl.ts';
import { developmentRecordingEndpoint, installDevelopmentRecordingShortcut } from './development/installDevelopmentRecordingShortcut.ts';
import { recordDevelopmentRendererConsole } from './development/recordDevelopmentRendererConsole.ts';
import { getLogDirectory } from '../shared/utils/pathManager.js';
import { store } from './store/index.ts';
import { describeRendererRecoveryDialog } from './app-lifecycle/functions/describeRendererRecoveryDialog.ts';
import { createWindowRendererRecovery } from './app-lifecycle/orchestration/createWindowRendererRecovery.ts';
import { createMainWindowCloseLifecycle } from './app-lifecycle/orchestration/createMainWindowCloseLifecycle.ts';
import { createWindowCloseDecisionHost } from './app-lifecycle/orchestration/createWindowCloseDecisionHost.ts';
import { createWindowClosePreparationHost } from './app-lifecycle/orchestration/createWindowClosePreparationHost.ts';
import {
  createWindowFirstPaintRevealController,
  type WindowFirstPaintRevealController,
} from './app-lifecycle/orchestration/createWindowFirstPaintRevealController.ts';
import {
  MAIN_WINDOW_ROLE_ARGUMENT,
  WINDOW_FIRST_PAINT_READY_CHANNEL,
  WINDOW_LOCALE_SYNC_CHANNEL,
  WINDOW_RENDERER_RECOVERED_CHANNEL,
  WINDOW_THEME_SYNC_CHANNEL,
  isMainWindowThemePreference,
  normalizeMainWindowThemePreference,
  resolveMainWindowBackgroundColor,
  type MainWindowThemePreference,
} from '../shared/app-lifecycle/definitions/mainWindowPresentation.ts';
import {
  PERF_OBSERVABILITY_WINDOW_ARGUMENT,
  shouldEnablePerfObservabilityForWindow,
} from '../shared/app-lifecycle/definitions/perfObservabilityWindowArgument.ts';
import {
  WINDOW_CLOSE_DECISION_DISMISS_CHANNEL,
  WINDOW_CLOSE_DECISION_PRESENTED_CHANNEL,
  WINDOW_CLOSE_DECISION_REQUEST_CHANNEL,
  WINDOW_CLOSE_DECISION_RESULT_CHANNEL,
  WINDOW_CLOSE_PREPARATION_RESULT_CHANNEL,
  WINDOW_CLOSE_RENDERER_READY_CHANNEL,
  WINDOW_CLOSE_REQUEST_CHANNEL,
  WindowCloseDecisionPresentedMessageSchema,
  WindowCloseDecisionResultMessageSchema,
  WindowClosePreparationResultMessageSchema,
  WindowCloseRendererReadyMessageSchema,
  WindowCloseRequestIdSchema,
  type WindowClosePrompt,
} from '../shared/app-lifecycle/definitions/windowCloseProtocol.ts';
import {
  WINDOW_FOCUS_STATE_CHANNEL,
  WindowFocusStateMessageSchema,
} from '../shared/app-lifecycle/definitions/windowFocusProtocol.ts';

// ====================== 模块内变量 ======================
// macOS 交通灯按钮视觉高度通常约为 12-14px，但为了视觉居中，通常 Y 值需要微调
// 对于 36px 的头部，Y=10px 通常比计算出的 12px 看起来更居中
// 红黄绿按钮高 14px，顶边放在 11 才与 36px 头部的图标同一中线（18）。
const MAC_TRAFFIC_LIGHT_Y = 11;

// 预加载脚本路径 (__dirname 将由 CJS 环境提供)
// 使用编译后的新版本 TypeScript preload 脚本
const preloadPath = path.join(__dirname, '../..', 'dist/main/preload.js');
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';

// 主窗口实例引用
let mainWindow: BrowserWindow | null = null;
let windowClosePermitted = false;
let readWindowClosePermission = () => windowClosePermitted;
let mainWindowCloseLifecycle: MainWindowCloseLifecycle | null = null;
let requestAppShutdown: NonNullable<MainWindowCloseConfiguration['requestShutdown']> | null = null;
let canAcceptWindowRequest = () => true;
let windowClosePreparationHost: WindowClosePreparationHost | null = null;
let windowCloseDecisionHost: WindowCloseDecisionHost | null = null;
// 界面在这段时间内没把弹窗画出来，就当它没有响应，改用系统框。
const CLOSE_DECISION_PRESENTATION_TIMEOUT_MS = 2_000;
const WINDOW_THEME_PREFERENCE_STORE_KEY = 'windowThemePreference';
let windowCloseProtocolInstalled = false;
let windowPresentationProtocolInstalled = false;
let windowFirstPaintRevealController: WindowFirstPaintRevealController | null = null;
let windowRendererRecovery: ReturnType<typeof createWindowRendererRecovery> | null = null;
let revealWhenCreated = false;
let mainWindowWasCreated = false;

function readPersistedWindowThemePreference(): MainWindowThemePreference {
  return normalizeMainWindowThemePreference(store.get(WINDOW_THEME_PREFERENCE_STORE_KEY));
}

function applyMainWindowBackgroundColor(
  targetWindow: BrowserWindow,
  preference: MainWindowThemePreference,
) {
  if (targetWindow.isDestroyed()) return;
  targetWindow.setBackgroundColor(
    resolveMainWindowBackgroundColor(preference, nativeTheme.shouldUseDarkColors),
  );
}

function syncPersistedWindowThemePreference(preference: MainWindowThemePreference) {
  if (store.get(WINDOW_THEME_PREFERENCE_STORE_KEY) !== preference) {
    store.set(WINDOW_THEME_PREFERENCE_STORE_KEY, preference);
  }
  const liveWindow = readLiveMainWindow();
  if (liveWindow) {
    applyMainWindowBackgroundColor(liveWindow, preference);
  }
}

function installWindowPresentationProtocol() {
  if (windowPresentationProtocolInstalled) return;
  windowPresentationProtocolInstalled = true;

  ipcMain.on(WINDOW_THEME_SYNC_CHANNEL, (event, value: unknown) => {
    if (!isCurrentMainFrameEvent(event)) return;
    if (!isMainWindowThemePreference(value)) return;
    syncPersistedWindowThemePreference(value);
  });

  ipcMain.on(WINDOW_FIRST_PAINT_READY_CHANNEL, (event) => {
    if (!isCurrentMainFrameEvent(event)) return;
    windowFirstPaintRevealController?.markFirstPaintReady();
    windowRendererRecovery?.firstPaintReady();
  });

  nativeTheme.on('updated', () => {
    const preference = readPersistedWindowThemePreference();
    if (preference !== 'system') return;
    const liveWindow = readLiveMainWindow();
    if (liveWindow) {
      applyMainWindowBackgroundColor(liveWindow, preference);
    }
  });
}

function readLiveMainWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** 弹窗在窗口里，窗口最小化或藏在后面时要先露出来。 */
function bringWindowToFront(targetWindow: BrowserWindow) {
  if (targetWindow.isMinimized()) targetWindow.restore();
  targetWindow.show();
  targetWindow.focus();
}

/**
 * 退出前的询问先用应用内弹窗；界面没就绪、没响应或已经消失时改用系统框，保证一定能回答、一定能退出。
 * Cmd+Q 也可能发生在窗口已销毁后，此时系统框不挂在窗口上。
 */
async function askCloseDecision(prompt: WindowClosePrompt, nativeDialog: Pick<MessageBoxOptions, 'message' | 'detail' | 'title' | 'buttons'>) {
  const targetWindow = readLiveMainWindow();
  if (targetWindow && windowCloseDecisionHost) {
    bringWindowToFront(targetWindow);
    const answer = await windowCloseDecisionHost.ask(prompt);
    if (answer !== 'unavailable') return answer;
    console.warn(`[Main Process] 界面没有响应退出询问，改用系统对话框 (${prompt.kind})`);
  }
  const options: MessageBoxOptions = { type: 'warning', defaultId: 0, cancelId: 0, noLink: true, ...nativeDialog };
  const liveWindow = readLiveMainWindow();
  const result = liveWindow ? await dialog.showMessageBox(liveWindow, options) : await dialog.showMessageBox(options);
  return result.response === 1 ? 'proceed' : 'return';
}

const requestExecutingCommandsCloseDecision: MainWindowCloseLifecyclePorts['requestExecutingCommandsDecision'] = async (_intent, activity) => {
  const { hasExecutingCommands, scheduledRunningCount } = activity ?? { hasExecutingCommands: true, scheduledRunningCount: 0 };
  // 安装更新的任务确认由更新入口负责；这里只处理普通关闭。
  const decision = await askCloseDecision(
    {
      kind: 'running_tasks',
      has_executing_commands: hasExecutingCommands,
      scheduled_running_count: scheduledRunningCount,
    },
    {
      title: '任务仍在运行',
      message: hasExecutingCommands ? '仍有命令正在运行' : '仍有定时任务正在运行',
      detail: [hasExecutingCommands ? '关闭 Linnya 将停止当前命令及其全部子进程。' : '',
        scheduledRunningCount > 0 ? `退出将中断 ${scheduledRunningCount} 个定时运行。` : ''].filter(Boolean).join('\n'),
      buttons: ['返回继续', '停止全部并关闭'],
    },
  );
  return decision === 'proceed' ? 'stop_and_close' : 'return';
};

const requestClosePreparationFailureDecision: MainWindowCloseLifecyclePorts['requestPreparationFailureDecision'] = async ({ stage, intent, error }) => {
  console.error(`[Main Process] 关闭准备失败 (${stage}):`, error);
  const decision = await askCloseDecision(
    stage === 'activity_query' ? { kind: 'activity_unknown' } : { kind: 'save_failed', intent },
    {
      title: stage === 'activity_query' ? '无法确认运行中的任务' : '文档保存未完成',
      message: stage === 'activity_query' ? '无法确认是否有正在运行的任务，退出将中止相关任务。' : '当前修改未能保存，继续操作将丢失未保存内容。',
      detail: stage === 'activity_query'
        ? '退出将停止当前任务及其全部子进程，可返回后重试。'
        : '继续操作将丢失未保存的修改，可返回后重试保存。',
      buttons: ['返回', intent === 'install_update' ? '仍要重启更新' : '仍要退出'],
    },
  );
  return decision === 'proceed' ? 'close_anyway' : 'return';
};

function prepareRendererForClose() {
  const contents = readLiveMainWindow()?.webContents;
  if (!contents || contents.isDestroyed() || contents.isCrashed()) {
    // 崩溃会留下 WebContents 对象，但已结束的页面无法回应保存握手。
    return Promise.resolve();
  }

  if (!windowClosePreparationHost) {
    return Promise.reject(new Error('主窗口关闭协议尚未初始化'));
  }
  return windowClosePreparationHost.prepare();
}

function isCurrentMainFrameEvent(event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>) {
  const targetWindow = readLiveMainWindow();
  if (!targetWindow || event.sender !== targetWindow.webContents) return false;
  return event.senderFrame === targetWindow.webContents.mainFrame;
}

function installWindowCloseProtocol() {
  if (windowCloseProtocolInstalled) return;
  windowCloseProtocolInstalled = true;

  ipcMain.on(WINDOW_CLOSE_RENDERER_READY_CHANNEL, (event, value) => {
    if (!isCurrentMainFrameEvent(event)) return;
    const parsed = WindowCloseRendererReadyMessageSchema.safeParse(value);
    if (!parsed.success) return;
    windowClosePreparationHost?.markRendererReady(parsed.data);
    windowCloseDecisionHost?.markRendererReady(parsed.data);
  });

  ipcMain.on(WINDOW_CLOSE_PREPARATION_RESULT_CHANNEL, (event, value) => {
    if (!isCurrentMainFrameEvent(event)) return;
    const parsed = WindowClosePreparationResultMessageSchema.safeParse(value);
    if (!parsed.success) return;
    windowClosePreparationHost?.resolvePreparation(parsed.data);
  });

  ipcMain.on(WINDOW_CLOSE_DECISION_PRESENTED_CHANNEL, (event, value) => {
    if (!isCurrentMainFrameEvent(event)) return;
    const parsed = WindowCloseDecisionPresentedMessageSchema.safeParse(value);
    if (parsed.success) windowCloseDecisionHost?.markPresented(parsed.data);
  });

  ipcMain.on(WINDOW_CLOSE_DECISION_RESULT_CHANNEL, (event, value) => {
    if (!isCurrentMainFrameEvent(event)) return;
    const parsed = WindowCloseDecisionResultMessageSchema.safeParse(value);
    if (parsed.success) windowCloseDecisionHost?.resolveDecision(parsed.data);
  });
}

function configureMainWindowCloseLifecycle({
  isBackendUnavailable = () => false,
  hasExecutingCommands = () => false,
  readActivity,
  requestExecutingCommandsDecision = requestExecutingCommandsCloseDecision,
  requestPreparationFailureDecision = requestClosePreparationFailureDecision,
  requestShutdown = async () => {
    const result = await prepareMainWindowForAppShutdown('ordinary_exit');
    if (result === 'ready_to_quit') {
      permitMainWindowCloseForAppShutdown();
      app.quit();
    }
    return result;
  },
  isWindowClosePermitted = () => windowClosePermitted,
  canAcceptWindowRequests = () => true,
}: MainWindowCloseConfiguration): void {
  installWindowCloseProtocol();
  requestAppShutdown = requestShutdown;
  canAcceptWindowRequest = canAcceptWindowRequests;
  readWindowClosePermission = isWindowClosePermitted;
  mainWindowCloseLifecycle = createMainWindowCloseLifecycle({
    isBackendUnavailable,
    hasExecutingCommands,
    readActivity,
    // 生产默认使用上面的询问；显式 port 只让真实 Electron E2E 确定性驱动同一关闭链。
    requestExecutingCommandsDecision,
    requestPreparationFailureDecision,
    prepareRendererForClose,
  });
}

function prepareMainWindowForAppShutdown(intent: MainWindowCloseIntent = 'ordinary_exit'): Promise<MainWindowCloseOutcome> {
  if (!mainWindowCloseLifecycle) {
    if (!readLiveMainWindow()) return Promise.resolve('ready_to_quit');
    return Promise.reject(new Error('主窗口关闭生命周期尚未配置'));
  }
  return mainWindowCloseLifecycle.requestClose(intent).then(outcome => {
    // 退出可能因为还有后台任务被用户取消，此时已崩溃的窗口仍需提供恢复入口。
    if (outcome === 'kept_open' && readLiveMainWindow()?.webContents.isCrashed()) {
      windowRendererRecovery?.offerReload();
    }
    return outcome;
  });
}

/**
 * 关窗许可只能由 App shutdown owner 单向提交。独立窄 port 让窗口 adapter 不需要知道
 * 普通退出、启动失败或更新安装的具体收口流程，也确保迟到 renderer 消息无法撤销许可。
 */
function permitMainWindowCloseForAppShutdown() {
  windowClosePermitted = true;
  windowRendererRecovery?.dispose();
}

function revealMainWindow() {
  if (!canAcceptWindowRequest()) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    // App ready 不等于 Linnya backend ready。首次窗口必须继续由 app-lifecycle 在数据库、
    // IPC 和协议初始化完成后创建；只有已经完成过首次启动的窗口才允许在关闭后重建。
    if (app.isReady() && mainWindowWasCreated) {
      createWindow();
      return;
    }
    revealWhenCreated = true;
    return;
  }
  revealWhenCreated = false;
  if (windowFirstPaintRevealController) {
    windowFirstPaintRevealController.requestReveal();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function isAllowedMainWindowNavigation(targetUrl: string) {
  if (process.env.NODE_ENV !== 'development') {
    return targetUrl.startsWith('file://');
  }

  try {
    return new URL(targetUrl).origin === new URL(DEV_SERVER_URL).origin;
  } catch {
    return false;
  }
}

// ====================== 窗口管理 ======================
/**
 * 创建主应用窗口
 */
function createWindow() {
  if (!canAcceptWindowRequest()) return null;
  // 第二次启动可能发生在 App ready 与正常窗口创建之间；窗口 owner 必须幂等，
  // 否则两条生命周期路径会各建一个窗口，并让后创建者覆盖唯一主窗口引用。
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;

  // 根据平台设置不同的窗口配置
  const isMac = process.platform === 'darwin';
  
  /*
   * 跨平台窗口框架配置：
   * - macOS: 使用原生标题栏 (frame: true + titleBarStyle: 'hiddenInset')
   *   系统会渲染原生的红黄绿按钮，AppHeader 作为覆盖层，左侧留出空间
   * - Windows/Linux: 使用完全自定义的无边框窗口 (frame: false)
   *   AppHeader 包含自定义的窗口控制按钮
   */
  installWindowPresentationProtocol();

  const recordingEndpoint = developmentRecordingEndpoint();
  const initialThemePreference = readPersistedWindowThemePreference();
  const initialBackgroundColor = resolveMainWindowBackgroundColor(
    initialThemePreference,
    nativeTheme.shouldUseDarkColors,
  );
  const windowConfig: BrowserWindowConstructorOptions = {
    width: 1400,
    height: 900,
    // 左栏达到 500px 时，仍要给文档主 pane 保留 480px；双 pane 放不下时由布局层临时收起右栏。
    minWidth: 980,
    minHeight: 300, // 设置最小高度，防止窗口过矮
    // 主窗口以隐藏态 + 匹配主题底色启动，等首帧绘制提交后再揭示，消除冷启动白屏与主题闪变。
    show: false,
    backgroundColor: initialBackgroundColor,
    webPreferences: {
      preload: preloadPath,
      additionalArguments: [
        MAIN_WINDOW_ROLE_ARGUMENT,
        ...(recordingEndpoint ? [developmentRecording.windowArgument] : []),
        ...(shouldEnablePerfObservabilityForWindow(process.env) ? [PERF_OBSERVABILITY_WINDOW_ARGUMENT] : []),
      ],
      nodeIntegration: false,
      contextIsolation: true,
      enableBlinkFeatures: HTML_CANVAS_BLINK_FEATURES,
      webSecurity: true,
    }
  };

  if (isMac) {
    // macOS: 使用原生标题栏样式
    windowConfig.frame = true;
    // 改为 'hidden' 模式，这样 trafficLightPosition 的设置才会完全生效且不受系统默认 inset 干扰
    windowConfig.titleBarStyle = 'hidden'; 
    // 与 36px 头部的图标按钮同一中线（见 MAC_TRAFFIC_LIGHT_Y）
    windowConfig.trafficLightPosition = { x: 12, y: MAC_TRAFFIC_LIGHT_Y };
  } else {
    // Windows/Linux: 使用无边框窗口
    windowConfig.frame = false;
  }

  mainWindow = new BrowserWindow(windowConfig);
  const targetWindow = mainWindow;
  const targetContents = mainWindow.webContents;
  const firstPaintRevealController = createWindowFirstPaintRevealController({
    showWindow: ({ focus }) => {
      if (targetWindow.isDestroyed()) return;
      if (targetWindow.isMinimized()) targetWindow.restore();
      targetWindow.show();
      if (focus) targetWindow.focus();
    },
  });
  windowFirstPaintRevealController = firstPaintRevealController;
  targetWindow.once('ready-to-show', () => {
    firstPaintRevealController.markReadyToShow();
  });
  if (process.env.NODE_ENV === 'development') {
    // 主窗口控制台落盘，agent 用探针 logs --attach 读取，不必让用户手动开 DevTools 复制。
    try {
      const logDirectory = getLogDirectory();
      recordDevelopmentRendererConsole(targetContents, logDirectory);
      if (recordingEndpoint) installDevelopmentRecordingShortcut(targetContents, logDirectory, recordingEndpoint);
    } catch (error) {
      console.warn('[window-manager] 开发 Renderer 控制台落盘未启用:', error);
    }
    // 开发快捷键属于当前窗口，不能注册全局热键抢走另一个 worktree 的按键。
    targetContents.on('before-input-event', (event, input) => {
      const modifier = process.platform === 'darwin' ? input.meta : input.control;
      if (input.type === 'keyDown' && modifier && input.shift && input.key.toLowerCase() === 'i') {
        event.preventDefault();
        targetContents.toggleDevTools();
      }
    });
  }
  if (!app.isPackaged && process.env.LINNYA_DEV_MODE === 'true') {
    const developmentTitle = `Linnya · ${path.basename(process.cwd())}`;
    targetWindow.setTitle(developmentTitle);
    targetWindow.on('page-title-updated', event => {
      event.preventDefault();
      targetWindow.setTitle(developmentTitle);
    });
  }
  const publishWindowFocusState = (focused: boolean) => {
    if (targetContents.isDestroyed()) return;
    const message = WindowFocusStateMessageSchema.parse({
      schema_version: 1,
      kind: 'window_focus_state',
      focused,
    });
    targetContents.send(WINDOW_FOCUS_STATE_CHANNEL, message);
  };
  const closePreparationHost = createWindowClosePreparationHost(targetContents.id, {
    createRequest: identity => ({
      schema_version: 1,
      kind: 'window_close_request',
      renderer_session_id: identity.rendererSessionId,
      request_id: WindowCloseRequestIdSchema.parse(randomUUID()),
    }),
    sendRequest: request => {
      if (targetContents.isDestroyed()) {
        closePreparationHost.rendererUnavailable();
        return;
      }
      targetContents.send(WINDOW_CLOSE_REQUEST_CHANNEL, request);
    },
  });
  windowClosePreparationHost = closePreparationHost;
  const closeDecisionHost = createWindowCloseDecisionHost({
    createRequest: (rendererSessionId, prompt) => ({
      schema_version: 1,
      kind: 'window_close_decision_request',
      renderer_session_id: rendererSessionId,
      request_id: WindowCloseRequestIdSchema.parse(randomUUID()),
      prompt,
    }),
    sendRequest: message => targetContents.send(WINDOW_CLOSE_DECISION_REQUEST_CHANNEL, message),
    sendDismiss: message => {
      if (!targetContents.isDestroyed()) targetContents.send(WINDOW_CLOSE_DECISION_DISMISS_CHANNEL, message);
    },
    startPresentationTimeout: onTimeout => {
      const timer = setTimeout(onTimeout, CLOSE_DECISION_PRESENTATION_TIMEOUT_MS);
      return () => clearTimeout(timer);
    },
  });
  windowCloseDecisionHost = closeDecisionHost;

  // 崩溃时不能再向页面查询当前语言。只保留本窗口上一次同步的语言，不另做持久化。
  let windowLocale = app.getLocale();
  targetContents.ipc.on(WINDOW_LOCALE_SYNC_CHANNEL, (event, locale: unknown) => {
    if (!isCurrentMainFrameEvent(event)) return;
    if (locale === 'zh-CN' || locale === 'en-US') windowLocale = locale;
  });

  async function askRecovery(kind: 'crash' | 'unresponsive', signal: AbortSignal) {
    // macOS 只有绑定父窗口的系统框才能在恢复响应后通过 signal 撤回。
    const { response } = await dialog.showMessageBox(targetWindow, {
      type: 'warning', defaultId: 0, cancelId: 0, noLink: true, signal,
      ...describeRendererRecoveryDialog(kind, windowLocale),
    });
    return response;
  }

  const recovery = createWindowRendererRecovery({
    reload: () => targetContents.reload(),
    terminateHungRenderer: () => targetContents.forcefullyCrashRenderer(),
    notifyRecovered: () => targetContents.send(WINDOW_RENDERER_RECOVERED_CHANNEL),
    requestQuit: () => targetWindow.close(),
    askAfterCrash: async signal => (await askRecovery('crash', signal)) === 1 ? 'quit' : 'reload',
    askWhenHung: async signal => (await askRecovery('unresponsive', signal)) === 1 ? 'reload' : 'wait',
  });
  windowRendererRecovery = recovery;
  targetContents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
    // 导航交替时旧请求可能以 ERR_ABORTED 结束，不能判定接替它的主页面也加载失败。
    if (!isMainFrame || errorCode === -3) return;
    firstPaintRevealController.markLoadFailed();
    closeDecisionHost.rendererUnavailable();
    closePreparationHost.rendererLoadFailed();
  });
  targetContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    // 页内跳转不换文档，原来的页面仍在监听。
    if (!isMainFrame || isInPlace) return;
    recovery.responsive();
    closePreparationHost.invalidateRenderer();
    closeDecisionHost.rendererUnavailable();
  });
  targetContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    // 重载复用同一 WebContents，每次进程消失都要释放旧页面的保存和退出握手。
    closePreparationHost.rendererUnavailable();
    closeDecisionHost.rendererUnavailable();
    if (reason !== 'clean-exit') console.error('[Main Process] 主窗口渲染进程退出', { reason, exitCode });
    recovery.rendererGone(reason, !canAcceptWindowRequest());
  });
  targetWindow.on('unresponsive', () => {
    closeDecisionHost.rendererUnresponsive();
    recovery.unresponsive();
  });
  targetWindow.on('responsive', recovery.responsive);
  mainWindowWasCreated = true;
  if (revealWhenCreated) revealMainWindow();
  // SEC-A4-01：主窗口不承载外部页面；外链必须走 open-external-url 的协议白名单。
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedMainWindowNavigation(targetUrl)) {
      event.preventDefault();
    }
  });

  // 根据开发环境加载URL
  if (process.env.NODE_ENV === 'development') {
    // 开发环境使用Vite服务
    // 清除缓存，确保加载最新的前端代码
    mainWindow.webContents.session.clearCache().then(() => {
      targetWindow.loadURL(DEV_SERVER_URL);
    }).catch(err => {
      console.error('[Main Process] Failed to clear cache:', err);
      // 即使清除缓存失败，也尝试加载URL
      targetWindow.loadURL(DEV_SERVER_URL);
    });
    // --- 移除: 不再自动打开 ---
    // mainWindow.webContents.openDevTools(); // 开发环境下自动打开开发工具
  } else {
    // 生产环境加载打包后的HTML
    // __dirname 是 dist/main, index.html 在 ../renderer/index.html
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // +++ 新增：监听窗口最大化/取消最大化事件，并通知渲染进程 +++
  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-state', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-state', false);
    }
  });

  // [macOS 全屏修复] 新增：监听进入/退出全屏事件，并通知渲染进程
  mainWindow.on('enter-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-state', true);
    }
  });

  mainWindow.on('leave-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-state', false);
    }
  });

  // BrowserWindow 才是跨应用切换时的原生窗口焦点真源；macOS 上不能依赖 WebContents first responder。
  // 最小化或隐藏时同样视作不在前台，避免可见性上报停留在聚焦态而漏发系统通知。
  const isWindowActivelyFocused = () => (
    !targetWindow.isDestroyed()
    && targetWindow.isFocused()
    && targetWindow.isVisible()
    && !targetWindow.isMinimized()
  );
  targetWindow.on('focus', () => publishWindowFocusState(isWindowActivelyFocused()));
  targetWindow.on('blur', () => publishWindowFocusState(false));
  targetWindow.on('minimize', () => publishWindowFocusState(false));
  targetWindow.on('hide', () => publishWindowFocusState(false));

  // +++ 新增：在窗口加载完成后发送初始的最大化状态 +++
  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      // [macOS 全屏修复] 同时检查全屏状态
      mainWindow.webContents.send('window-maximized-state', mainWindow.isMaximized() || mainWindow.isFullScreen());
    }
    publishWindowFocusState(isWindowActivelyFocused());
  });

  // ++ 移除默认菜单栏 ++
  Menu.setApplicationMenu(null);

  // 最后窗口在 macOS 也代表本地命令 owner 结束。不能只 close BrowserWindow 后让 App 隐藏驻留，
  // 也不能用固定 timeout 越过 renderer 保存；确认后统一转入 App will-quit 收口链。
  mainWindow.on('close', (event) => {
    if (readWindowClosePermission()) return;
    event.preventDefault();
    if (!requestAppShutdown) {
      console.error('[Main Process] App 退出 owner 尚未配置，保持窗口打开');
      return;
    }
    void requestAppShutdown().catch((error) => {
      console.error('[Main Process] 主窗口关闭准备失败，保持窗口打开:', error);
    });
  });

  mainWindow.on('closed', () => {
    recovery.dispose();
    if (windowRendererRecovery === recovery) windowRendererRecovery = null;
    firstPaintRevealController.dispose();
    if (windowFirstPaintRevealController === firstPaintRevealController) {
      windowFirstPaintRevealController = null;
    }
    closePreparationHost.rendererUnavailable();
    if (windowClosePreparationHost === closePreparationHost) {
      windowClosePreparationHost = null;
    }
    closeDecisionHost.rendererUnavailable();
    if (windowCloseDecisionHost === closeDecisionHost) windowCloseDecisionHost = null;
    mainWindow = null;
  });
  return mainWindow;
}


// ====================== 导出 ======================

const getMainWindow = () => mainWindow;

export {
  configureMainWindowCloseLifecycle,
  createWindow,
  getMainWindow,
  isCurrentMainFrameEvent,
  permitMainWindowCloseForAppShutdown,
  prepareMainWindowForAppShutdown,
  revealMainWindow,
};
