/** Electron Main 入口。先登记协议和取得实例锁，再加载会创建运行状态的模块。 */
import { app } from 'electron';
import path from 'node:path';
import process from 'node:process';
import { CONVERSATION_CONTROL_CONNECTION_FILE_NAME } from '@app/schemas/conversation-control';
import { bootstrapDevEnv } from '../infra/adapters/development-environment/functions/bootstrapDevEnv';
import { claimPrimaryAppInstance, configureDevelopmentAppProfile } from './app-instance';
import { registerAppProtocolSchemesAsPrivileged } from './protocols/registerAppProtocolSchemes';
import { configureWindowsAppIdentity } from './windows-app-identity/configureWindowsAppIdentity';

void startNormalAppMode().catch(handleNormalAppBootstrapFailure);

async function startNormalAppMode(): Promise<void> {
  bootstrapDevEnv({
    isPackaged: app.isPackaged,
    developmentRoot: process.cwd(),
  });
  registerAppProtocolSchemesAsPrivileged();
  // 命令模块在开发环境加载后求值，同时保持后续 Windows 标识和 profile 在 ready 前同步配置。
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- esbuild 将该同步加载的内部模块编入 Main。
  const { tryStartPluginCliMode }: typeof import('./command-mode') = require('./command-mode.ts');
  if (tryStartPluginCliMode()) return;

  // 频繁换文档时，旧视图与新视图的分配会叠在一起。收紧 V8 增长余量和新生代半区，
  // 保留原有老生代上限，显式指定的调试参数优先。
  if (!app.commandLine.hasSwitch('js-flags')) {
    app.commandLine.appendSwitch('js-flags', '--heap-growing-percent=10 --max-semi-space-size=16');
  }
  // Chromium 让渲染进程的每个线程多留一批 0.5～32 KB 的空闲块，长文档翻动后能占二十多 MB。
  // 改用它在页面转后台时的小档：打字、滚动和切换文档的实测耗时不变。
  if (!app.commandLine.hasSwitch('disable-features')) {
    app.commandLine.appendSwitch('disable-features', 'PartitionAllocLargeThreadCacheSize');
  }
  configureWindowsAppIdentity(app);

  const developmentProfile = configureDevelopmentAppProfile({
    app,
    developmentMode: process.env.LINNYA_DEV_MODE === 'true',
    developmentRoot: process.cwd(),
    developmentInstanceRootOverride: process.env.LINNYA_DEV_INSTANCE_ROOT,
  });
  if (developmentProfile && !process.env.LINNYA_CLI_CONNECTION_FILE) {
    process.env.LINNYA_CLI_CONNECTION_FILE = path.join(
      developmentProfile, 'runtime', CONVERSATION_CONTROL_CONNECTION_FILE_NAME,
    );
  }

  const ownership = claimPrimaryAppInstance({
    app,
    revealPrimaryWindow() {
      void import('./window-manager.ts')
        .then(({ revealMainWindow }) => revealMainWindow())
        .catch(handleMainWindowRevealFailure);
    },
  });
  if (ownership.status === 'secondary') {
    console.info('[AppInstance] 当前 profile 已有运行实例，已请求唤醒窗口，本次启动退出。');
  }
  if (ownership.status === 'primary') {
    if (!app.isPackaged && process.env.LINNYA_DEV_MODE === 'true') {
      const {
        createNodeDevelopmentDataFilesystem,
      } = await import('../app-hosts/linnya/adapters/development-data-filesystem/createNodeDevelopmentDataFilesystem.ts');
      const {
        createDevelopmentDataLifecycle,
      } = await import('../app-hosts/linnya/application/development-data-lifecycle');
      const developmentDataLifecycle = createDevelopmentDataLifecycle({
        filesystem: createNodeDevelopmentDataFilesystem(),
      });
      const { resolveDevelopmentInstancePaths } = await import('../shared/runtime-paths');
      await developmentDataLifecycle.ensureReady({
        developmentRoot: resolveDevelopmentInstancePaths(
          process.cwd(), process.env.LINNYA_DEV_INSTANCE_ROOT,
        ).instanceRoot,
        appVersion: process.env.APP_VERSION || 'development',
      });
    }

    // 单实例锁已经取得，但启动尚未完成。模块求值和同步初始化必须继续属于同一个
    // bootstrap Promise；否则顶层依赖失败会变成无人接管的 rejection，并留下桌面 owner。
    const { initialize } = await import('./app-lifecycle.ts');
    await initialize();
  }
}

function writeMainProcessFailure(marker: string, error: unknown) {
  const reason = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${marker}\n${reason}\n`);
}

function handleMainWindowRevealFailure(error: unknown) {
  // 第二实例唤醒发生在 App 正常运行期，不应误走启动失败并关闭当前任务；稳定标记让
  // 宿主日志仍能观察失败，同时明确消费异步 import 的 rejection。
  writeMainProcessFailure('linnya.main.reveal_failed', error);
}

function handleNormalAppBootstrapFailure(error: unknown) {
  writeMainProcessFailure('linnya.main.bootstrap_failed', error);
  try {
    app.exit(1);
  } catch {
    // Electron 本身不可加载时没有桌面生命周期可收口，只能让 Node 按失败码退出。
    process.exitCode = 1;
  }
}
