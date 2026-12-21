# Electron App 生命周期

本目录只放 App owner 级别的定义与编排。Commands domain 负责命令状态和进程 owner；窗口层只读取“是否存在真实执行中的命令”，不能取得 PID、handle 或停止单条命令的内部能力。

最后窗口、菜单退出、启动失败和安装更新共用一个 typed App shutdown owner。普通退出有活动命令时先让用户返回或停止全部；安装更新的任务确认由[应用更新](../update/README.md)在提交前完成（列出 Agent 运行、命令与知识库导入，确认后先暂停 Agent 运行），这里不再询问，但复用同一 renderer 保存屏障。窗口编排不直接结束命令 owner，也不能自行放行关闭。正式收口先停止 Backend admission 并等待 Command/Profiled Code Sandbox owner，随后卸载 Backend plugin runtime resources，最后才由 Desktop Host 销毁 Browser Pretext 等隐藏窗口；不能在仍有后端调用时抢先关闭 Desktop capability。

退出意图遵循“先提交者唯一生效”：普通退出与安装更新在确认阶段互不抢占，启动失败可以接管尚未提交的确认；一旦进入 `shutdown_committed`，迟到 IPC、activate、second-instance 和另一种退出意图都不能替换它。统一 commit port 会为普通退出、安装更新和启动失败单向放行 BrowserWindow，不能把许可放进普通 `app.quit()` 分支，否则 updater handoff 会被正式 close listener 拦截。`preparing_exit` 期间原窗口保持可用，但不允许创建第二个窗口；用户返回后才恢复 `running`。

普通退出提交后，Main 通过仍就绪的 Backend activity port 暂停前台运行，让 Flow 保存断点并释放在途的模型请求，再关停 App Server。暂停步骤报错时仍会回收 Backend，关停失败会反映在退出码中。用户在关窗确认时选择返回，原运行继续。

普通退出与启动失败在参与者和日志收口后由 Electron 退出；启动失败固定退出码 1。更新只有在下载 ready、用户确认、renderer 保存、网页 renderer/measurement/backend/命令 owner 和日志全部收口后才调用 updater handoff。handoff 前切换到 `update_handoff`，使 `quitAndInstall()` 触发的 `before-quit`/`will-quit` 不再被 host 拦截；该阶段有意保持到进程交给 updater。“重启以更新”使用 `restart` 模式，handoff 抛错则恢复 committed 并以 1 退出。普通退出时若已有下载完成的更新，同一条收口链结束后以 `install_on_exit` 模式顺带安装且不重新打开；这一步失败不影响普通退出，仍以 0 退出。`autoInstallOnAppQuit` 必须关闭，安装只经过这个 owner。

不能恢复固定等待时间。renderer 在 App 根监听安装后先声明就绪，主进程才发送带页面会话和唯一请求编号的保存请求；插件初始化不阻塞这次握手。慢保存不是保存成功；保存失败默认保持窗口并允许下一次关闭重试，只有明确确认放弃未保存修改才继续。请求发出后页面导航会让旧请求明确失败，旧页面结果不能完成新请求。renderer 已销毁或其进程已崩溃时，页面无法回应保存请求，继续结束 App owner。主页面明确加载失败时，正在等待就绪和之后发起的关闭都进入保存失败确认。子框架失败与被后续导航取消的请求不作此判断。新导航或页面就绪会清除失败状态，正常慢启动仍等待握手。

Desktop 从 supervisor 的 `waitForExit()` 接纳 App Server 已退出事实。普通关窗与 Cmd+Q 在已退出时跳过活动 RPC，仍保留 renderer 保存屏障；不能把 RPC 超时或其它查询错误当作“没有任务”。后台尚未确认退出但活动查询失败时，询问用户返回还是仍要退出。renderer 明确报告保存失败时，单独说明可能丢失未保存修改，只有用户明确选择继续才放行。并发关闭共享同一次确认与保存，用户返回后可以重试；正常慢保存仍没有强制放行超时。

退出前的三种询问（任务仍在运行、无法确认任务、保存失败）用应用内弹窗，文案归 Renderer。主进程发出询问后，界面 2 秒内没有回报“弹窗已经画出来”、没有就绪、失去响应或已经消失时，撤回应用内询问并改用系统框，保证一定能回答、一定能退出；弹窗画出来以后不限时等用户。两条路径的默认都是返回。规则在 `orchestration/createWindowCloseDecisionHost.ts`。

主窗口的页面恢复由 [createWindowRendererRecovery](./orchestration/createWindowRendererRecovery.ts) 管理，与后台服务的重启分开。非正常退出时在原窗口完整重载，距上次崩溃不足 60 秒则暂停自动重载，由用户选择重新加载或退出。退出仍经统一关窗流程，用户取消退出后保留恢复入口。每次渲染进程消失都释放该页面的保存与确认握手，正常退出和应用退出准备期间不自动重载。

窗口报告无响应后再等 10 秒。恢复响应会取消计时并撤回已显示的原生对话框。选择等待后如果仍卡住，可以再次选择。只有用户明确选择重新加载才终止卡住的进程，复用退出事件重载一次，这次主动结束不计作崩溃。原生提示由 [Main 文案表](./functions/describeRendererRecoveryDialog.ts) 按主窗口同步的界面语言提供，首次同步前使用系统语言。恢复通知只在新页面首帧握手后发给当前主窗口。

主进程还负责在后端和 worker 启动前冻结默认模型配置路径。完整 App 验收和企业部署可以通过 `MODEL_REGISTRY_DEFAULTS_PATH` 提供已经存在的绝对路径；相对路径或不存在的路径会明确阻止启动。未显式配置时，发布态只读取 `app.getAppPath()/dist/domains/model-catalog/default_models.json`，开发态只读取启动 cwd 所代表仓库根下的源码资产。`app.getAppPath()` 在 `electron dist/main/main.cjs` 开发命令中是 bundle 入口目录，不能当作仓库根；这里不搜索父目录、不维护候选路径，也不建立第二套模型目录或缺失文件回退。

产品版本同样由 App owner 在启动时解析一次：发布包使用 `app.getVersion()`；源码运行必须使用
正式 `dev:electron` / `start:electron` 启动器从根 manifest 注入的 `APP_VERSION`。开发命令直接
启动 Main bundle 时，Electron 的 `getVersion()` 是运行时版本，不能作为 Linnya 版本回退。
缺少开发版本会阻止启动；Main 不把根 manifest 打进 bundle，也不在运行时搜索文件。
发行身份校验、Backend bootstrap、ready 与 CLI doctor 共享这份版本事实，Backend 不重新读取环境。

命令执行 owner 的退出收口属于本目录与 [Electron Command Hosts](../commands/README.md) 的组合合同；具体命令终态仍由 Commands owner 提供，窗口层不能自行猜测。

诊断日志也属于 App owner 生命周期。`app-lifecycle.ts` 在任何业务日志写入前确定正式日志路径并启用唯一文件 writer，退出时负责 drain。App Server 和 Worker 都只生产严格日志 envelope：App Server 通过非阻塞 reverse RPC、Worker 通过所属 owner 转发，不能自行打开第二个日志文件或让日志反压阻塞业务事件循环。

控制台只是独立的诊断输出端，不决定业务或文件日志是否成功。共享 Logger 的所有等级统一写 stderr，避免转发器安装前的初始化日志污染 App Server 的 stdout control protocol。进程级输出端同时处理同步写入异常、write 回调和 stream error，失败后停止继续写入，文件 writer 仍独立工作。这个策略覆盖启动终端退出后的重复 `EPIPE`，不依赖 Electron 全局 console 的错误策略，也不安装全局异常吞噬器。文件 sink 失败的单次告警同样使用这个输出端，避免双重失败再次触发未捕获异常。自动化启动 App 时应把长期进程的 stdout/stderr 接到有生命周期管理的终端或文件，不能遗留无人读取的临时管道。

Main 的 event-loop 响应性 monitor 同样由 App owner 创建和停止。它每 5 秒读取一次 delay histogram 与 event-loop utilization；p99 超过 25ms 或单窗 max 超过 100ms 时写结构化告警。健康 sample 默认不写日志，只有显式设置 `LINNYA_RESPONSIVENESS_DIAGNOSTICS=true` 的基线运行才记录，避免观测本身制造周期日志压力。sample 不能成为业务事实或 UI 状态。

生产 Main 只加载由精确 Electron Main Process 生成的 `main.jsc`；App Server 以固定随包 Node 直接执行 `app-server-entry.cjs`/`app-server-backend.cjs`。构建会主动删除旧 `ts-backend.js/.cjs/.jsc`，启动链没有同进程 fallback。Main 在创建业务窗口前等待 App Server 的真实 ready 事实；数据格式升级较久时，等待期间只显示[数据升级窗口](../data-upgrade-window/README.md)，它在主窗口创建后才关闭；关闭 App、启动失败和 updater handoff 都通过同一 owner 收口 App Server 及其全部后代。

源码开发按工作目录隔离 Electron profile，Main 在锁之前配置 `_dev_electron`，业务 `_dev_data` 默认保持原位；`LINNYA_DEV_INSTANCE_ROOT` 同时移动两者和启动前 epoch 检查。
Desktop 通过 bootstrap 一次传入当前 Renderer origin 和 API/Qdrant 动态端口请求；Backend 不自行读取
Vite 环境或猜默认地址。详见[并行开发](../../../docs/development/env-local.md)。

Backend ready 之前的启动失败由 Main 显示原生对话框，再走同一启动失败收口。对话框不依赖主窗口、Renderer 或 Preload，只有「重新启动」「复制诊断信息」「退出」三个按钮；复制后重新显示同一对话框，不提供删除数据、重置或跳过迁移。原因来自 App Server 的 `startup_failure` 类别（磁盘已满、无法读写数据目录、磁盘读写出错、数据被占用、数据来自更早或更新的版本、数据升级失败、数据文件损坏）；Main 自身的启动失败没有类别，按原因未知说明并附上错误文案。只有版本准入拒绝时才说“原数据没有改动”；迁移失败如实说明停在哪一步、这一步已回滚。诊断信息只含版本、系统、类别、错误码、迁移步骤、数据目录和错误文案，用户主目录写成 `~`。文案与诊断由 `functions/describeStartupFailureDialog.ts` 生成，按钮循环在 `orchestration/presentStartupFailureDialog.ts`。
凭据文件损坏等可修复错误不能只记日志后静默退出；文件适配器仅提供不含凭据内容的错误消息。

主窗口为消除冷启动白屏与主题闪变，创建时固定使用 `show: false`、带主窗口角色参数 `--linnya-window-role=main`，并从 profile 配置同步读取上次持久化的主题偏好（`'light' | 'dark' | 'moon-blue' | 'system'`）与 `nativeTheme.shouldUseDarkColors` 解析原生窗口 `backgroundColor`（精确对齐 `@linnya/renderer-ui` 的 `--color-bg-default`）。`index.html` 在任何脚本和样式加载前通过内联同步脚本按本地存储与系统偏好设置 `data-linnya-ui-theme` 及初始底色；Renderer 首帧挂载完成并经过 `onNextPaint` 后经 preload 发出 `window-first-paint-ready` 揭示窗口，`createWindowFirstPaintRevealController` 同时维护 `ready-to-show` 短兜底、绝对超时与 `did-fail-load` 兜底，保证异常场景不会永久隐藏。主题偏好与背景色合同唯一定义于 `src/shared/app-lifecycle/definitions/mainWindowPresentation.ts`。
