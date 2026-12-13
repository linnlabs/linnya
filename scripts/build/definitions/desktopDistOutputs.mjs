/**
 * Host 自带的任务 Worker（业务 Worker 随插件 artifact 发布，不在这里）。
 * tsup.worker.config.ts 按它构建，探针和安装包共用派生的产物清单。
 */
export const DESKTOP_TASK_WORKER_NAMES = Object.freeze(['audio-processing', 'plugin-runtime', 'semantic-schema']);
export const DESKTOP_TASK_WORKER_FILES = Object.freeze(DESKTOP_TASK_WORKER_NAMES.map(name => `${name}.worker.cjs`));

/** 任务 Worker 的源码入口。 */
export function desktopTaskWorkerEntry(name) {
  return `src/infra/task-queue/workers/${name}.worker.ts`;
}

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
