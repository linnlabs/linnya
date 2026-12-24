# Electron Desktop Host

`src/electron-main/` 是 Linnya Desktop Host 的入口和 Electron adapter 所在地。它拥有 Electron App 生命周期、窗口与系统能力、Preload/IPC 安全边界，以及独立 App Server 进程的启动、监督和关闭。

这个目录名不能直接代表运行 owner：部分 App Server 代码仍因历史原因物理位于这里。判断职责时必须沿生产组合根和调用链确认执行进程，不能仅凭路径归类。

桌面启动在创建 Chromium 渲染进程前把 V8 堆增长比例设为 10%，新生代半区最多 16 MiB。频繁替换大型编辑视图时，较早回收旧对象可减少同时驻留的 DOM 与 JS 堆。老生代上限和文档预算保持原样。同时关掉渲染进程的大块线程缓存（`PartitionAllocLargeThreadCacheSize`），每个线程不再囤积 0.5～32 KB 的空闲块。升级 Electron 时核对这个名称是否还在，改名后不会报错，只会失去效果。外部明确指定的 js-flags 与 disable-features 保持原样，App Server 的独立 Node 参数仍由进程适配器管理。

## 负责与不负责

Electron Main 负责：

- 单实例、启动、窗口、权限、协议、更新和统一退出；
- 从打包事实与受信发行清单解析 `source / community / official` 发行身份，并把它冻结到 App Server bootstrap；
- 解析并冻结 Desktop 路径与平台事实，启动固定 Node 中的 App Server；
- 向 App Server 提供 系统浏览器、文件定位、隐藏 Chromium、PDF 和文本测量等窄 Desktop capability；
- 对 Renderer 页面身份做 admission，并转发 App Server 已登记的 data-only request/push；
- 通过 Preload 暴露受限 Renderer API，不向页面暴露 Electron 对象或任意 IPC。

Electron Main 不负责：

- HTTP/SSE、业务数据库、Agent loop、模型 Provider 或插件 Backend；
- Commands、Sandbox、Knowledge、Workspace 等业务规则和状态 owner；
- 解释 App Server 业务 payload、复制业务 registry，或为业务建立第二套 enabled/permission 状态。

业务 Backend 的生产组合根是 [`src/app-hosts/linnya/app-server-runtime`](../app-hosts/linnya/app-server-runtime/README.md)，后端总导航见 [`src/README.md`](../README.md)。

## 启动与关闭主链

1. `index.ts` 准备开发环境、注册 privileged scheme、按命令行选择受控插件 CLI 或桌面模式。只有桌面模式取得单实例锁。
2. `app-lifecycle.ts` 冻结桌面路径，在 `app.whenReady()` 后准备插件环境、注册协议处理器和系统权限策略。
3. `app-server-runtime/` 用随包固定 Node 启动唯一 App Server，传入严格 bootstrap，并等待真实 ready identity。
4. Main 注册 Renderer request gateway、Commands 的 Desktop admission host 和自身拥有的系统 IPC，然后创建主窗口。
5. 普通退出、启动失败和安装更新统一经过 `app-lifecycle/`：先停止 App Server 及其后代，再释放 Desktop capability、日志和窗口。

Renderer 权限处理器在启动时对所有桌面平台统一安装，默认拒绝未声明权限，不依赖 Electron 的默认放行。macOS 麦克风系统授权请求异步发起，不作为 App Server 或窗口就绪的前置条件；系统弹窗未处理、用户拒绝或请求失败时，启动链仍继续，录音能否使用由实际系统权限决定，请求失败保留诊断。

Main 不允许加载 `app-server-backend.cjs`、打开 `workspace.sqlite`，也不存在同进程 Backend fallback。

上述入口和 IPC 源文件参加根项目的严格 TypeScript 检查。开发与正式包都直接运行 `dist/main/main.cjs`，不编译字节码：实测字节码不会让启动更快，还会关掉 V8 的延迟编译，多占约 8 MB 常驻内存。

主进程包（`dist/main/main.cjs`）也不得把 Backend 的装配代码内联进来：`build:main` 按 esbuild metafile 检查输入模块和代码体积（规则见 [`desktopMainBundleBoundary.mjs`](../../scripts/build/functions/desktopMainBundleBoundary.mjs)），发现只属于 App Server 的模块、Schemas 包根或超过体积上限即构建失败。桌面启动通过动态导入装配应用，从 `@app/schemas` 根入口取值会初始化整套合同。运行时值只从[公开子路径](../../packages/schemas/README.md#11-导入与公开出口)导入。Main 与 App Server 共用的模块如果有聚合入口，只属于 App Server 的转出要放进单独入口，例如 `backend-renderer-requests/app-server.ts`。

需要核对归属的图片也遵守此边界：协议在 App Server ready 后注册，只把地址解码后转给当前实例认证的固定 HTTP 端点，归属和内容校验留在 Backend。不能在协议里调用数据库单例，也不能把这类地址当路径解析。`media://load/asset-image/` 是文档受管图片，见 [Markdown 图片资产编排](../app-hosts/linnya/application/markdown-image-assets/README.md)；`media://load/conversation-image/` 是回答里的对话图片，地址只含对话编号和 `conversation:` locator，见 [File Link Use Case](../app-hosts/linnya/application/file-link/README.md#对话图片)。

## 修改地图

| 要修改什么 | 第一入口 | 边界 |
| --- | --- | --- |
| 启动、单实例、窗口关闭、App 退出 | [`index.ts`](./index.ts)、[`app-lifecycle/`](./app-lifecycle/README.md)、`window-manager.ts` | 只编排 App owner，不取得 Backend 内部对象 |
| App Server 子进程、bootstrap、双向 RPC | [`app-server-runtime/`](./app-server-runtime/README.md) | Main 只托管进程并实现 Desktop reverse capability |
| 启动时的“正在升级数据”窗口 | [`data-upgrade-window/`](./data-upgrade-window/README.md) | 只消费 App Server 启动进度；不读数据库、不决定迁移 |
| Renderer 的 Preload API 与 IPC 白名单 | `preload/`、`ipc/index.ts`、`ipc/handlers/index.ts` | 页面只见稳定 DTO；新增业务 handler 应注册到 App Server request registry |
| App Server 业务请求转发 | `app-server-runtime/orchestration/registerBackendRendererRequestIpcHandlers.ts` | 只转发 App Server 已登记 channel，完整合同见 [Backend Renderer Requests](../app-hosts/linnya/adapters/backend-renderer-requests/README.md) |
| OAuth browser、文件定位、PDF、隐藏窗口等 | `desktop-capabilities/`、`hidden-worker/`、`measurement/`、`web-render/` | 对外只实现 [Desktop capability ports](../app-hosts/linnya/desktop-capabilities/README.md) |
| 插件本机文件链接 | [Desktop 文件链接](./desktop-capabilities/local-file-links/README.md)、`ipc/handlers/plugins/local-file-links-ipc.ts` | 隔离 Preload 校验手势，Main 只向 App Server 核对插件资格，保留本地路径和系统操作 |
| 按钮或菜单触发粘贴 | `ipc/handlers/system/window-paste-ipc.ts`、`preload/modules/window-paste-preload.ts` | 只接受由用户操作引起、来自主窗口主框架且窗口在前台的请求，调用 `webContents.paste()`；不返回剪贴板内容，不放行 `clipboard-read` |
| 外部 Agent 技能的读取与安装 | `desktop-capabilities/agent-skill-setup/`、`ipc/handlers/system/agent-skill-setup-ipc.ts` | 读写的是用户主目录下各家 Agent 的技能目录，不属于 Workspace，所以留在 Main，不经 App Server；能否覆盖的规则在 `@app/schemas/agent-skill` |
| 自定义协议与受管媒体 | `protocols/`、`plugins/loader/pluginProtocol.ts` | scheme 必须在 `app.ready` 前登记；文件路径必须经过准入 |
| Command 审批/权限的页面身份与 RPC | [`commands/`](./commands/README.md)、`ipc/handlers/commands/` | 命令 owner 在 App Server；Main 不处理 stdout、PTY 或命令状态 |
| 发行身份 | [`distribution`](./distribution/README.md) | 未打包固定为 `source`；未通过发行清单验签的包固定为 `community` |
| 更新与安装交接 | `update-manager.js`、`update/` | 只有 `official` 可连接发行服务；安装必须复用统一 App shutdown owner |
| Renderer 权限与窗口安全 | `security/`、`window-security-boundary.test.ts` | 默认拒绝未声明权限，不放宽任意导航或窗口创建 |

网页渲染首次请求时才加载 Worker 和域名后缀表，加载完成再排队。取得槽位后同步创建 Worker，以便退出时统一回收。音频读写只在需要查询 MIME 表时加载 `mime-types`。

跨进程 DTO 与 schema 统一归 [`packages/schemas`](../../packages/schemas/README.md)，不能在 Main 和 Renderer 各自复制 shape。

Core 的文件定位、媒体读取 IPC 和路径型 `media://` 共用 [路径准入](./ipc/handlers/system/media-path-rules.ts)。Main 先用受管根地址和系统选择器登记的会话读授权检查请求，再与 App Server 共用[受管路径解析](../features/system/media/functions/resolveManagedReadPath.ts)逐段检查受管目录里的链接。相对 `doc-image` 地址只能在 `DocumentMedia` 内解析。路径型协议用 403 拒绝未经授权的请求，已授权而缺失的文件返回 404。媒体 IPC 返回稳定的缺失或失败消息，省略本机路径和系统诊断。

粘贴、拖入和选择文件插图由 [mediaService](./services/mediaService.ts) 共用同一写入准备流程。文档 ID 必须原样对应一个目录段。创建文件时从 Workspace 根开始检查，`DocumentMedia` 和文档目录本身都在检查范围内，链接不能把写入带出本篇文档。只补建缺失的目录，末段文件独占创建，选择器的读授权不能扩大写入范围。菜单插图的 `media:pick-and-embed-image` 仅在用户取消选择时返回 `canceled: true`。窗口、读取或嵌入失败均返回未取消的失败结果，供编辑器显示现有错误提示。

受管文档窗口使用 `CanvasDrawElement` 单一 Blink 能力，不启用全量实验特性。隐藏 Worker 的 `renderingMode` 由通用 descriptor 明确选择：默认后台窗口只承诺排版，需要实际绘制时使用 Electron offscreen。选择经严格 RPC codec 传递，不按插件身份判断；生命周期、取消和销毁仍由 HiddenWorkerHost 拥有。

实际绘图还需有效viewport。`renderViewport`是显式光栅能力：由Worker在串行执行边界申请有界物理尺寸，Main校验窗口身份、按所属屏幕倍率调整content尺寸；后续排队请求不能提前改变在途绘图。不能用测高成功或paint事件代替正文像素验收。

## 历史物理目录债务

以下内容目前仍在 `src/electron-main/**`，但其运行 owner 是 App Server：

- `routes/**` 与 `services/apiServer.ts`：Express 路由和 HTTP Server；
- `services/database.ts`、`services/serviceInitializer.ts` 及相关业务服务：数据库和 Backend 初始化；
- `ipc/handlers/workspace/**`、`knowledge-base/**`、`todo/**`、`plugins/**` 等业务 handler：由 App Server 的 Renderer request registry 注册；
- `plugins/loader/`、`plugins/store/` 中的磁盘 backend loader、Renderer entry 构建和商店数据代码。

其中也夹有真正的 Main adapter，例如 `pluginProtocol.ts` 和 `prepareElectronPluginRuntimeEnvironment.ts`。因此不要整目录搬迁，也不要继续向这些历史位置新增 Backend 业务；应先确认唯一 owner、公开合同和调用链，再按 domain/feature 分批归位。

`commands/production-runtime`、`commands/runner-runtime` 和 `sandbox-runtime` 中还保留平台 fixture 或历史 Electron composition。生产 Commands/Sandbox owner 以 App Server 和 [Commands domain](../domains/commands/README.md) 为准，不能把 fixture 当作当前生产入口。

## 开发约束

- Main 与 App Server 只交换严格、可序列化的 bootstrap/RPC DTO；大字符串和二进制走受管 mailbox。
- Main 不导入业务 domain 内部实现；App Server 也不导入 Electron、`BrowserWindow`、`ipcMain` 或 `shell`。
- Renderer request 必须先经过页面身份与 channel admission；未知 channel、失效页面和越界路径应失败关闭。
- Desktop capability 必须是窄 port，不能开放 Electron 对象、任意 method table、真实凭据或未经准入的物理路径。
- `app.isPackaged` 与 `LINNYA_DEV_MODE` 都不能证明官方发行身份；新增官方服务统一消费[发行身份合同](../shared/distribution-identity/README.md)。
- 开发环境加载早于 command mode，启动提示只能写 stderr；stdout 保留给命令结果，不能让 dotenv 提示破坏 JSON 协议。
- 正式包关闭 Electron `enableCookieEncryption` fuse。即使业务不调用 `safeStorage`，开启 Cookie 加密也会在 macOS 访问系统钥匙串，并可能等待授权而阻塞退出。Cookie 使用 Chromium 默认的文件存储；API Key/OAuth/插件凭据仍只由 App Server 的私有文件凭据 owner 保存，不能借 Cookie 存储。此前开启加密的测试 profile 不作为 Cookie 迁移来源；验收必须使用全新 profile，验证启动、重启与正常退出，并读取实际成品 fuse。
- 架构或运行 owner 变化时，同步更新本 README 和对应 owner README，不以兼容 fallback 掩盖双 owner。

## 验证

按改动 owner 运行相邻测试。涉及 Main/App Server 边界时，至少执行：

```bash
pnpm vitest run \
  src/electron-main/app-instance \
  src/electron-main/app-lifecycle \
  src/electron-main/app-server-runtime
pnpm guard:app-server-backend-boundary
```

导出 IPC 的 macOS 真机回归使用 `pnpm run test:desktop-main:export`，覆盖目录授权、批量写入、PDF 与取消。

窗口、权限、协议、更新、Commands 或隐藏 Worker 改动还需运行对应目录的 integration test；发布与 Electron 真机选择见[构建与测试指南](../../docs/development/build-and-test.md)。
