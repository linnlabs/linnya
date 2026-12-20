# Electron App Server Runtime

本目录是 Desktop Main 对独立 App Server 的 composition root。Main 只解析随包固定 Node、编码一次性
bootstrap、托管子进程生命周期，并注册隐藏 Chromium worker、文本测量、PDF、OAuth browser
与 Web Read renderer 等窄 Desktop reverse RPC。Backend 业务、Commands owner 和 Sandbox owner 不在这里创建。

模型、OAuth 和插件凭据统一由 App Server 直接保存到应用 profile 的文件存储。Main 不拥有凭据文件，
不注册加解密、迁移或凭据读写 RPC。公开合同见[文件凭据存储](../../infra/adapters/credential-storage/file/README.md)。

Renderer 直接用 HTTP 访问 App Server，每段进行中的对话占一条流式响应。Chromium 对同一地址默认只给 6 条连接，
占满后所有普通请求都会排队，因此入口在 ready 之前用 Electron 的 `ignore-connections-limit` 对本机监听地址取消上限，
见 [`liftApiConnectionLimit.ts`](./functions/liftApiConnectionLimit.ts)。改监听地址时两处共用同一个常量，不要各写一份。

App Server 不继承 Electron Main 的环境。命令所需的完整宿主登录环境走独立 bootstrap contract；sidecar 自身只取得
声明过的系统与 Linnya 配置变量，明确排除 `ELECTRON_RUN_AS_NODE`、`NODE_OPTIONS` 等启动注入入口。

隐藏 worker 是高权限 Desktop 能力。Main 会解析 symlink 并要求 HTML 与 preload 都是非空文件，且同时位于同一个
已批准插件 artifact 根目录中；仅有“绝对路径”不构成授权。

窗口关闭前的“是否仍有命令运行”也通过独立 activity RPC 查询。它只返回布尔事实，不把 process handle、PID 或
Commands owner 内部状态暴露给 Main，并允许原有关闭确认编排直接等待真实 App Server 状态。

App owner 在启动后监听 supervisor 的真实退出结果，记录是否意外退出，并把退出事实提供给关闭和更新入口。
进程已退出时不再发活动查询；RPC 超时不代表进程已退出，不能据此忽略仍可能运行的任务。
此处不按名称扫描或强杀其它进程。Backend 后代的失主清理仍由公共平台 owner（macOS owner pipe /
Windows Job）负责，Main 的正式 shutdown 继续清理自身 Desktop capability。
