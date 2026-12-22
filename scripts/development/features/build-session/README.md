# Electron 开发构建会话

本 feature 只拥有开发任务依赖、首次成功和进程释放。编译配置仍归各 package/build owner，运行时业务就绪仍归 App Server。

`pnpm run dev:electron` 按 `definitions/electronDevelopmentBuilds.mjs` 的依赖图启动构建：独立 runtime、WASM、资源和
原生检查可以并行；Schema 的 CJS/ESM 与 Provider Catalog 就绪后才放行 Backend、Main 和插件消费者。
Vite 在自身依赖完成后启动并预热；Electron 等待所有本轮构建、资源复制与门禁完成。`--build-only` 走完全相同的准备链并关闭会话，不打开 Electron。

单独启动已构建的 Desktop 时，`start:electron` 用 [wait-on 配置](./definitions/electronStartup.mjs) 等待[与探针共用的 Desktop 产物](../../../build/definitions/desktopDistOutputs.mjs)，另等独立构建的插件文件与 Schema。CLI 的专用入口和其他平台的命令进程不参与本机启动。`dev:electron` 仍以本轮构建成功事件为准。

同时进行的首轮构建不超过本机核数，等依赖的任务不占名额。整套 watcher 常驻约 12 GB；`--build-only`（探针与 CI 用它）不会再有编辑，
tsup 构建按监听模式的写法生成产物但不打开文件监听，每个 watcher 首轮成功后就退出、交还内存，名额在进程退出后才让给下一个构建。3 核 7 GB 的 GitHub macOS 机器因此峰值约 4 GB，
不再换页把单个插件拖到几分钟、让产物自检超时。日常 `dev:electron` 保留全部 watcher，小内存机器优先用探针。

长期构建通过子进程 IPC 报告成功，不解析终端文案，不用旧文件存在充当 ready。首次构建失败立即阻断启动，后续编辑错误留在 watcher 中报告，修复后继续重建。
同一构建进程承担首轮与后续监听，tsup 的首轮 ready 包含声明生成，配置的资源复制也属于构建完成条件。
单次任务通过退出码报告成功。Schema watch 的双格式修正归 `packages/schemas/scripts/watch-runtime.cjs`。

磁盘插件通过自身 metadata 声明 tsup 配置，见 [plugin-backend-composition](../plugin-backend-composition/README.md)。
插件与 Core Backend 的 watcher 更新磁盘制品，已经运行的 App Server 不自动替换模块；Backend 改动需重启开发会话，Renderer 继续使用 Vite HMR。

退出、信号和首次构建失败统一进入进程 scope，只关闭本次启动的子进程与 Vite。watcher 先收到关闭消息；未退出的进程树在限定时间后终止。
不得按进程名清理机器上的其他 Electron/Node，也不能通过跳过门禁或自动重置数据缩短启动。

行为验证覆盖独立任务并行与并行上限、依赖只执行一次、旧产物不能掩盖失败、watcher 保持、提前释放与退出收口；真实配置验证使用
`pnpm run dev:electron --build-only`。涉及应用交互时再运行隔离的 Electron E2E。

并行 worktree 使用各自的 Vite 实际监听 URL，端口不设两个实例的上限。Desktop 退出只报告 exited，
不能像单次构建那样把 code=0 写成 ready；真正的 `[Desktop] ready` 由 Main 在 Backend 就绪且
主页面加载完成后报告。profile、服务与数据隔离见[开发配置](../../../../docs/development/env-local.md)。

配置构建入口支持 tsup 单配置与多配置数组。每个配置保留自己的 entry 与 onSuccess，首轮必须等全部入口（含声明生成）成功后运行完整产物脚本并放行消费者；不能把配置数组 spread 成无 entry 的对象。后续成功构建的产物脚本串行执行，一次失败不能阻塞后续修正后的成功事件。
