# Sandbox Runtime Infrastructure

这里放 Profiled Code Sandbox 的物理进程 adapter，不拥有 profile、capability、结果投影或 Commands 权限。

`local-process/child/sandboxUtilityProcess.ts` 同时接受 Electron Utility `process.parentPort` 与 Node child IPC，但一次运行只会绑定其中一种父通道；协议、ACK 和 terminal 完全相同。`createNodeSandboxUtilityProcessFork` 使用显式绝对路径的 headless Node、空 `execArgv`、无窗口配置和一次性 IPC child，不读取 PATH 或回退 Electron 主可执行文件。

真正的 evaluator 仍由 Utility 内的公共 local-process owner 启动，App Host 只有在 output drain、tree empty、resource release 和运行目录清理都完成后才公开终态。

改动 Utility 或 evaluator 入口后运行 `pnpm run test:shell-tool:sandbox-utility-process`。它构建 Main 与 sandbox runner，先用 `guard:sandbox-utility-bundle` 核对子进程入口只出现在各自的 bundle 里（按入口报错文案计数），再跑真实子进程场景。入口文案改了要同步守卫脚本。GitHub 平台构建和 `ci:local` 的 macOS 步骤复用已构建的产物，运行同一命令的 `:prepared` 入口，避免验收中重写共享 dist。
