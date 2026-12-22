import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startRendererDevelopmentServer } from './startRendererDevelopmentServer.mjs';
import {
  APP_LAUNCHER_HANDLES_RELAUNCH_ENV,
  APP_LAUNCHER_RELAUNCH_EXIT_CODE,
} from '../features/build-session/definitions/appLauncherRelaunch.mjs';

import { resolveDevelopmentBackendDirectories } from '../features/plugin-backend-composition/functions/resolveDevelopmentBackendDirectories.mjs';
import { discoverWorkspaceDiskBackendPlugins } from '../features/plugin-backend-composition/functions/discoverWorkspaceDiskBackendPlugins.mjs';

import { createDevelopmentProcessScope } from '../features/build-session/orchestration/createDevelopmentProcessScope.mjs';
import { runDevelopmentBuildGraph } from '../features/build-session/orchestration/runDevelopmentBuildGraph.mjs';
import { createElectronDevelopmentBuilds } from '../features/build-session/definitions/electronDevelopmentBuilds.mjs';
import {
  developmentAttachmentFile, removeDevelopmentAttachment, reserveLoopbackPort, writeDevelopmentAttachment,
} from '../features/dev-attach/functions/developmentAttachment.mjs';

import { openRecordingControl } from '../features/dev-recording/orchestration/recordingControl.mjs';

export { startRendererDevelopmentServer };

export async function runElectronDevelopment({ buildOnly = false } = {}) {
  const enableRecording = process.platform === 'darwin' && !buildOnly;
  const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const pnpmCli = process.env.npm_execpath;
  if (!pnpmCli) throw new Error('请通过 pnpm run dev:electron 启动开发会话');
  const plugins = discoverWorkspaceDiskBackendPlugins(repositoryRoot);
  const backendDirectDirs = resolveDevelopmentBackendDirectories(plugins, process.env.LINNYA_PLUGIN_BACKEND_DIRECT_DIRS);
  const scope = createDevelopmentProcessScope(buildOnly ? { env: { ...process.env, LINNYA_DEVELOPMENT_BUILD_ONLY: '1' } } : {});
  const attachmentFile = developmentAttachmentFile(repositoryRoot);
  const requestedStop = Promise.withResolvers();
  const requestStop = () => requestedStop.resolve('stop');
  process.on('SIGINT', requestStop);
  process.on('SIGTERM', requestStop);
  let rendererStartup, recording;
  const tasks = createElectronDevelopmentBuilds({ repositoryRoot, pnpmCli, plugins });
  tasks.push({ id: 'renderer', dependencies: ['schemas', 'provider-catalog', 'wasm'] });
  const failed = scope.failure.then(error => { throw error; });

  try {
    const outcome = await Promise.race([
      runDevelopmentBuildGraph(tasks, task => {
        if (task.id !== 'renderer') {
          const build = scope.start(task);
          // 只构建时首轮成功就让 watcher 退出交还内存；进程退出后名额才让给下一个构建。
          return buildOnly ? { ready: build.ready.then(build.release) } : build;
        }
        rendererStartup = startRendererDevelopmentServer({ recording: enableRecording });
        return { ready: rendererStartup };
      }, { concurrency: os.availableParallelism() }).then(() => 'ready'),
      failed,
      requestedStop.promise,
    ]);
    if (outcome === 'stop' || buildOnly) return;
    const { url } = await rendererStartup;
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));
    const require = createRequire(import.meta.url);
    // 已收到本轮全部成功事件；此处不再运行 wait-on 或第二轮编译。
    // 只在回环开 CDP，供探针 --attach 只读查看本会话；端口与 Renderer 地址写进本实例 profile。
    // Desktop 以约定退出码请求重开时（后台服务停止后恢复），只重启 Electron，保留 Vite 与构建 watcher。
    if (enableRecording) recording = await openRecordingControl(repositoryRoot, url);
    while (true) {
      const cdpPort = await reserveLoopbackPort();
      recording?.setPagePort(cdpPort);
      const electron = scope.start({
        id: 'electron', cwd: repositoryRoot, file: process.execPath,
        args: [
          require.resolve('electron/cli.js'),
          '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${cdpPort}`,
          'dist/main/main.cjs',
        ], watch: false, runtime: true, relaunchExitCode: APP_LAUNCHER_RELAUNCH_EXIT_CODE,
        env: {
          NODE_ENV: 'development', LINNYA_DEV_MODE: 'true', APP_VERSION: packageJson.version,
          VITE_DEV_SERVER_URL: url, ...recording?.env,
          LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: backendDirectDirs,
          [APP_LAUNCHER_HANDLES_RELAUNCH_ENV]: '1',
        },
      });
      writeDevelopmentAttachment(attachmentFile, {
        cdpPort, viteUrl: url, launcherPid: process.pid, startedAt: new Date().toISOString(),
      });
      const ended = await Promise.race([electron.done, failed, requestedStop.promise]);
      if (ended !== 'relaunch') break;
      await recording?.suspend();
    }
  } finally {
    await recording?.close();
    removeDevelopmentAttachment(attachmentFile, process.pid);
    await scope.stop();
    if (rendererStartup) {
      const renderer = await rendererStartup.catch(() => null);
      await renderer?.viteServer.close();
    }
    process.off('SIGINT', requestStop);
    process.off('SIGTERM', requestStop);
  }
}

const invokedModuleUrl = process.argv[1] === undefined
  ? undefined
  : pathToFileURL(process.argv[1]).href;

if (import.meta.url === invokedModuleUrl) {
  runElectronDevelopment({ buildOnly: process.argv.includes('--build-only') }).catch((error) => {
    console.error('[dev:electron] 启动失败:', error);
    process.exitCode = 1;
  });
}
