import { desktopEsbuildTargets } from './desktopEsbuildTargets.mjs';

/**
 * Host 自带的任务 Worker（业务 Worker 随插件 artifact 发布，不在这里）。
 * tsup.worker.config.ts 按它构建，探针和安装包共用派生的产物清单。
 */
export const DESKTOP_TASK_WORKER_NAMES = Object.freeze(['audio-processing', 'plugin-runtime', 'semantic-schema']);
function desktopTaskWorkerFile(name) {
  return `${name}.worker.cjs`;
}
export const DESKTOP_TASK_WORKER_FILES = Object.freeze(DESKTOP_TASK_WORKER_NAMES.map(desktopTaskWorkerFile));

/** 任务 Worker 的源码入口。 */
export function desktopTaskWorkerEntry(name) {
  return `src/infra/task-queue/workers/${name}.worker.ts`;
}

// 只共享入口和输出目录。直接加载 tsup 配置会执行构建准备（例如解除编译缓存只读权限）。
// CLI 与 App Server 一起构建，但 Desktop 不启动 CLI，所以 CLI 入口留在 tsup.backend 配置里。
export const desktopAppServer = {
  outDir: 'dist/main',
  entry: {
    'app-server-entry': 'src/app-hosts/linnya/app-server-runtime/entry/appServerProcessEntry.ts',
    'app-server-font-scan': 'src/app-hosts/linnya/app-server-runtime/entry/fontScanProcessEntry.ts',
    'app-server-backend': 'src/app-hosts/linnya/app-server-runtime/entry/appServerBackendEntry.ts',
  },
};

export const desktopSandboxRunner = {
  outDir: 'dist/main/sandbox',
  entry: {
    sandboxUtilityProcess:
      'src/infra/adapters/sandbox-runtime/local-process/child/sandboxUtilityProcess.ts',
    sandboxEvaluatorProcess:
      'src/infra/adapters/sandbox-runtime/local-process/evaluator/sandboxEvaluatorProcess.ts',
  },
};

export const desktopCommandRunner = {
  outDir: 'dist/main/commands',
  entry: {
    commandRunnerProcess: 'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.ts',
    'commandRunnerProcess.darwin': 'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.darwin.ts',
    'commandRunnerProcess.win32': 'src/infra/adapters/command-runtime/runner/entry/commandRunnerProcess.win32.ts',
    commandRunnerUtilityProcess: 'src/infra/adapters/command-runtime/runner/child/commandRunnerUtilityProcess.ts',
    'commandRunnerUtilityProcess.darwin': 'src/infra/adapters/command-runtime/runner/entry/commandRunnerUtilityProcess.darwin.ts',
    'commandRunnerUtilityProcess.win32': 'src/infra/adapters/command-runtime/runner/entry/commandRunnerUtilityProcess.win32.ts',
  },
};

export const measurementWorkerHtml = {
  source: 'src/electron-main/measurement/worker.html',
  output: 'dist/main/worker.html',
};

// 命令入口按平台加载同名后缀包；另一平台的文件不参与本机启动判断。
function desktopProcessBundles({ outDir, entry }) {
  return Object.entries(entry)
    .filter(([name]) => !/(?:\.darwin|\.win32)$/u.test(name) || name.endsWith(`.${process.platform}`))
    .map(([name, source]) => ({ source, output: `${outDir}/${name}.cjs` }));
}

/** 独立启动等待文件，探针还检查新鲜度。两条路径必须覆盖同一组 Desktop 产物。 */
export const desktopStartupBundles = [
  ...Object.values(desktopEsbuildTargets).map(target => ({ source: target.entryPoints[0], output: target.outfile })),
  measurementWorkerHtml,
  ...[desktopAppServer, desktopSandboxRunner, desktopCommandRunner].flatMap(desktopProcessBundles),
  ...DESKTOP_TASK_WORKER_NAMES.map(name => ({
    source: desktopTaskWorkerEntry(name), output: `dist/${desktopTaskWorkerFile(name)}`,
  })),
];

/**
 * 安装包里的 dist/ 只收 Desktop 自己的构建产物：
 * - `main`：Main、Preload、测量 Worker（desktopEsbuildTargets）、App Server Backend（tsup.backend）、loader 与主进程字节码；
 * - `renderer`：Vite；
 * - 任务 Worker（tsup.worker，输出在 dist/ 根上）。
 *
 * dist/ 里还会有别的东西，都不能进安装包：发布用的运行时组件（runtime-components）、本机插件目录验收留下的
 * 开发 catalog 与它的签名私钥（dev-plugin-catalog）、以及旧构建残留（例如插件化以前的 Worker）。
 * 构建前不清空 dist/，因为发布流程会在同一目录先产出运行时组件；所以只能在打包时按这份清单挑。
 */
export const DESKTOP_DIST_PACKAGE_ENTRIES = Object.freeze([
  'main',
  'renderer',
  ...DESKTOP_TASK_WORKER_FILES,
]);
