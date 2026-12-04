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
  contents.once('did-finish-load', () => {
    if (!socket.destroyed) send({ type: 'ready', logDirectory });
  });
  socket.on('error', error => console.warn('[dev:recording] 控制通道', error.message));
  socket.on('close', () => app.dock?.setBadge(''));
  contents.once('destroyed', () => socket.destroy());
  createInterface({ input: socket }).on('line', line => {
    const message: unknown = JSON.parse(line);
    if (typeof message !== 'object' || message === null || !('state' in message)) return;
    switch (message.state) {
      case 'recording':
        app.dock?.setBadge('REC');
        break;
      case 'saving':
        app.dock?.setBadge('…');
        break;
      case 'saved':
        app.dock?.setBadge('✓');
        break;
      case 'failed':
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
    send({ type: 'toggle', at: performance.timeOrigin + performance.now() });
  });
}
