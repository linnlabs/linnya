import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { recordWindow } from './recordWindow.mjs';
import { prepareRecordingRoot } from '../infrastructure/recordingFiles.mjs';
import { recordingRootName } from '../definitions/recording.mjs';
const exec = promisify(execFile);

export async function openRecordingControl(repository, target) {
  const token = randomUUID();
  const instanceRoot = resolve(repository, process.env.LINNYA_DEV_INSTANCE_ROOT?.trim() || '.');
  const root = join(instanceRoot, '_dev_data', recordingRootName);
  let port, peer, session, logDirectory;
  let tail = Promise.resolve();
  function status(state, detail = {}) {
    if (peer?.writable) peer.write(JSON.stringify({ state, ...detail }) + '\n');
  }
  function queue(action) {
    tail = tail.then(action).catch(error => {
      console.error('[dev:recording]', error.message);
      status('failed', { reason: error.message });
    });
    return tail;
  }
  async function finish(reason, at) {
    const recording = session;
    session = undefined;
    if (!recording) return;
    status('saving');
    const result = await recording.stop(reason, at);
    console.info(`[dev:recording] ${result.status} ${join(root, result.id)}`);
    status(result.status === 'complete' ? 'saved' : 'failed', {
      id: result.id,
      reason: result.errors.join('，'),
    });
  }
  async function toggle(at, start) {
    // 开始写盘失败后，排队中的停止请求仍然代表停止。
    if (!start) return finish('shortcut', at);
    if (session) return;
    await access(join(instanceRoot, '_dev_data', '.linnya-development-data.json'));
    const id = `${new Date(at).toISOString().replaceAll(':', '-')}-${randomUUID()}`;
    const git = Promise.all(
      [
        ['rev-parse', 'HEAD'],
        ['status', '--porcelain'],
      ].map(args => exec('git', args, { cwd: repository }))
    ).then(
      ([head, changes]) => ({ commit: head.stdout.trim(), dirty: Boolean(changes.stdout.trim()) }),
      error => ({ error: error.message })
    );
    await prepareRecordingRoot(root);
    session = await recordWindow(port, target, join(root, id), {
      id,
      requestedAt: at,
      early: true,
      repository,
      instanceRoot,
      logDirectory,
      source: git,
    });
    status('recording', { id });
  }
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', error => console.warn('[dev:recording] 控制连接', error.message));
    socket.once('close', () => {
      sockets.delete(socket);
      if (peer === socket) peer = undefined;
    });
    const lines = createInterface({ input: socket });
    lines.on('line', line => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        socket.destroy();
        return;
      }
      if (msg?.token !== token) {
        socket.destroy();
        return;
      }
      if (msg.type === 'ready' && typeof msg.logDirectory === 'string') {
        peer = socket;
        logDirectory = msg.logDirectory;
        queue(async () => {
          if (session) {
            try {
              await session.resume(port, target);
              status('recording', { id: session.id, resumed: true });
            } catch (error) {
              await finish('resume-failed', Date.now());
              throw error;
            }
          }
        });
      } else if (peer === socket && msg.type === 'toggle' && Number.isFinite(msg.at))
        queue(() => toggle(msg.at, msg.start === true));
    });
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return {
    env: {
      LINNYA_DEV_RECORDING_PORT: String(server.address().port),
      LINNYA_DEV_RECORDING_TOKEN: token,
    },
    setPagePort(value) {
      port = value;
    },
    suspend() {
      return queue(async () => {
        await session?.suspend();
      });
    },
    async close() {
      await queue(() => finish('desktop-exit', Date.now()));
      for (const s of sockets) s.destroy();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
