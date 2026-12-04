import { observeDocument } from './recording-observer/observeDocument.mjs';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { app, type WebContents } from 'electron';

/** 只注册到开发启动器创建的主窗口，录制时角标也只属于本 Desktop 进程。 */
export function installDevelopmentRecordingShortcut(
  contents: WebContents,
  logDirectory: string
): void {
  const port = process.env.LINNYA_DEV_RECORDING_PORT;
  const token = process.env.LINNYA_DEV_RECORDING_TOKEN;
  if (app.isPackaged || process.platform !== 'darwin' || !port || !token) return;
  const socket = connect({ host: '127.0.0.1', port: Number(port) });
  const send = (message: object) => socket.write(JSON.stringify({ ...message, token }) + '\n');
  // 主窗口完成首次导航后才能从调试端口认出目标；同一窗口的普通重载由采集端自行分段。
  let announced = false;
  const announce = () => {
    if (announced || socket.destroyed) return;
    send({ type: 'ready', logDirectory });
    announced = true;
  };
  contents.once('dom-ready', announce);
  socket.on('error', error => console.warn('[dev:recording] 控制通道', error.message));
  // 固定的隔离 world 与网页全局对象不共享。只有按键时才注入，CDP 连接完成后接管同一观察器。
  const world = 1189;
  let requested = false;
  const release = () => {
    if (!requested || contents.isDestroyed()) return;
    requested = false;
    void contents
      .executeJavaScriptInIsolatedWorld(world, [{ code: 'globalThis.__stopLinnyaRecording?.()' }])
      .catch(error => console.warn('[dev:recording]', error.message));
  };
  socket.on('close', () => {
    release();
    app.dock?.setBadge('');
  });
  contents.once('destroyed', () => socket.destroy());
  createInterface({ input: socket }).on('line', line => {
    const message: unknown = JSON.parse(line);
    if (typeof message !== 'object' || message === null || !('state' in message)) return;
    switch (message.state) {
      case 'recording':
        if ('resumed' in message && message.resumed === true) requested = true;
        app.dock?.setBadge('REC');
        break;
      case 'saving':
        app.dock?.setBadge('…');
        break;
      case 'saved':
        app.dock?.setBadge('✓');
        break;
      case 'failed':
        release();
        app.dock?.setBadge('!');
        break;
    }
  });
  contents.on('before-input-event', (event, input) => {
    if (input.code !== 'KeyR' || !input.control || !input.meta || !input.alt || input.shift) return;
    event.preventDefault();
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (socket.destroyed) {
      app.dock?.setBadge('!');
      return;
    }
    announce();
    const at = performance.timeOrigin + performance.now();
    requested = !requested;
    if (requested) {
      // 先把注入送到主文档，再让启动器发现页面、查源码和建目录。之后同窗口的输入可以随即到达。
      void contents
        .executeJavaScriptInIsolatedWorld(world, [{ code: `(${observeDocument})(true)` }])
        .catch(error => console.warn('[dev:recording] 首批观察', error.message));
    }
    send({ type: 'toggle', at, start: requested });
  });
}
