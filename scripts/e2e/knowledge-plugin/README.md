# 知识库插件的真实 Desktop 验收

验收使用真实 Main、Preload、Backend、插件 artifact 和受管 Worker；模型请求只发送合成资料到本机回环协议 fixture，不需要服务商密钥。它验证协议和产品数据流，不验证上游模型质量。

`pnpm -s test:frontend:e2e --plugin knowledge` 运行常规场景。加 `--suite full --list` 查看[完整套件](../README.md)的开发与磁盘制品、断点和平台条件。参数来自[断点定义](./checkpointCases.mjs)，Qdrant 启动故障的临时检出限制见[运行环境](./qdrantFaultEnvironment.mjs)。

## Windows 安装目录布局

从 macOS 设置 `LINNYA_WINDOWS_SSH_HOST`、`LINNYA_WINDOWS_SSH_USER`、`LINNYA_WINDOWS_SSH_KEY` 和 `LINNYA_WINDOWS_INTERACTIVE_USER`，执行 `node scripts/e2e/knowledge-plugin/windows.acceptance.mjs`。目标普通用户必须已经登录 Windows 桌面。源码必须已提交；候选绑定 Git commit/tree、生产依赖锁、插件 ZIP 和运行时哈希。

Windows 子进程单独使用本次目录下的 `LOCALAPPDATA`、Electron profile 和 Workspace。脚本顺序启动两个同名 profile，验证第一个登记的模型在第二个不可见，并核对各自的实际数据目录。长命令场景通过回环模型驱动正式父 Agent，模型读取工具消息的 `command_control` 首行，收到中间输出时使用最新游标继续等待。等待次数有上限，成功退出才结束该步。

还需显式提供 `LINNYA_WINDOWS_VC_RUNTIME_DIR`，指向有逐文件来源证据的 Visual Studio x64 CRT 目录。脚本复用正式 `prepareWindowsAppLocalRuntime` 拷贝三处 app-local CRT，并在 Windows 普通用户下执行原版 `after-sign-runtime-assets.cjs` 的 `release_unsigned` 收尾；App 未签名、微软 CRT 和 Node 真验签、原生模块哈希均通过后才启动业务。不会从系统目录或其他应用借 DLL，也不注入验签替身。候选记录原版收尾脚本和 CRT 哈希，回执保存正式生成的运行时清单。

脚本按公共生产构建入口生成 Host JS、Renderer、官方插件、Node、Qdrant 和 Windows 原生依赖，再用 electron-builder 的正式目录布局装配。验收入口是实际 `dist/main/main.cjs`，身份为 community。该流程不制作 NSIS、不生成发行清单或字节码、不签名、不上传，不能作为正式发布或安装卸载的通过证据。

若已有同版本 Windows Electron ZIP，可显式设置 `LINNYA_WINDOWS_ELECTRON_ZIP`。脚本会从 GitHub 官方发布回读 SHASUMS256、验证完整 ZIP 哈希后才交给 electron-builder 的 `electronDist`，并将来源和哈希写入候选。不会关闭校验或修改全局下载配置。

通过普通用户的限权交互任务启动真实 App，用 CDP 操作用户界面，业务只经正式 Preload/plugin IPC 与受管 HTTP 上传。覆盖文档摄入、图谱两类 Worker、检索重排、已保存内容预览、插件停启和正常删除；图像/PDF 场景同时检查安装目录外插件的原生依赖及 PDF ESM 加载。SSH 控制账号应具备计划任务和 CIM 访问权限，交互用户仍是已登录的普通测试用户；生产验收复用这两个账号的分工。安装树、profile、Workspace、任务、归属进程均在唯一 token 范围内，成功或失败都先取回日志/截图/回执再清理，不接触用户 App 数据。

同一场景从商店走默认保留与卸载删除两条分支，核对入口、运行产物、原文、Qdrant 集合、SQLite 状态和迁移账本。保留后重装要使用原索引、默认启用，且不能为旧资料重发嵌入请求；删除后重装必须是空库。保留和删除之后从普通用户端用 Win32 `FileStandardInfo.AllocationSize` 直接读取 NTFS 的实际分配量。原值留在证据里；按每个条目的完整 512 字节块转换后，与商店字节数和分类展示对照。不能用文件逻辑长度，或把另一次 `stat.blocks` 当成独立证据。

故障场景由普通用户抢先在回环地址持有端口，从上传界面触发 Qdrant 绑定失败；释放端口、在商店停启后，同一个 App 必须继续完成实际摄入与检索。清理场景另用普通用户的真实 NTFS 文件句柄拒绝删除，核对残留提示和安装门禁；释放句柄后从详情重试。两种故障不修改虚拟机系统或主应用的数据。

需要长期保存证据时，调用方按[验收证据](../../test-runner/features/acceptance-evidence/README.md)协议传入 `ACCEPTANCE_EVIDENCE_DIR`；默认 `createEvidence` 也会保留本机证据目录。失败场景不会自动置绿，清理时发现需要强制终止的残留进程也会失败。

## 索引重建回归

现有 `scripts/e2e/knowledge-index/desktop.acceptance.mjs` 保留五个原文保留、身份不匹配、失败、取消及重启恢复场景；其业务入口同样走正式插件 IPC/上传，模型用途从用户可见设置选择，不再导入已移除的 Renderer owner。

## macOS 隔离探针

知识库不随安装包分发：`knowledgeStore.fixture.mjs` 加载时在本机回环地址启动开发插件 catalog（`scripts/e2e/plugin-remote/devPluginCatalog.fixture.mjs`），并设置 `LINNYA_DEV_PLUGIN_CATALOG_*`，之后探针实例里的安装、自动恢复与重装都走已验签 catalog 的远程安装路径；`reinstall-crash.fixture.ts` 在同一远程安装入口的真实写入点强杀。

`KNOWLEDGE_PLUGIN_MODE=bundled pnpm exec tsx scripts/e2e/knowledge-plugin/desktop.acceptance.mjs` 使用同一隔离探针，并显式选择现有磁盘 Renderer 模式；脚本断言 `plugin://knowledge/dist/renderer/index.js`、active 安装来源和真实界面入口，不能仅用 Backend IPC 成功推断 Renderer 已加载。默认 dev 模式仍用于源码界面调试。两种模式都记录实际入口 URL。

这是未打包 Host 上的真实插件产物验收，不等于 macOS 已签名安装包验收。运行前按正式插件构建/预置流程生成知识库 artifact；启动不会绕过 artifact 校验。

`pnpm exec tsx scripts/e2e/knowledge-plugin/default-install.acceptance.mjs` 验证新 profile 不装、只有旧默认库和合成派生文件不装、旧原文或旧文档记录触发安装、主动卸载后不会自动装回。其它产品场景在需要时从插件市场手动装，不依赖首启自动装。

`pnpm exec tsx scripts/e2e/knowledge-plugin/qdrant-startup-fault.acceptance.mjs missing-binary|invalid-storage` 只在系统临时目录的独立 `linnya-knowledge-upgrade.*` 检出运行。通过上传界面实际触发故障，核对提示与日志分开。`missing-binary` 删除已安装 Qdrant 运行时组件的可执行文件，并在场景期间移走源码运行才有的 extraResources 开发副本（正式安装包没有这一份，留着会掩盖故障）；界面须提示重新安装知识库，按提示卸载保留数据后从商店安装，必须只补齐运行时组件并恢复上传。`invalid-storage` 恢复测试产物后停启插件。两者最后都重新上传并校验 SQLite。

`pnpm exec tsx scripts/e2e/knowledge-plugin/surfaces.acceptance.mjs` 固定使用磁盘 Renderer：实际创建项目与关联，A 打开时右键 B 并核对摄入原文，检查 Markdown/Slides 原菜单，以及停用后的弹窗/入口撤销与关联保留。它只打开导出选项，不执行系统文件保存对话框。

两检索工具、深搜、分块读取及组装的项目范围与历史证据由插件的真实 SQLite/SoT/Host runtime 集成回归覆盖。现有产品 CLI 的基础工具白名单不包含知识库工具；本脚本不扩大该白名单，也不将集成回归写成 Desktop 上的工具执行。

`pnpm exec tsx scripts/e2e/knowledge-plugin/agent-lifecycle.acceptance.mjs` 在隔离 Desktop 的真实对话里发送消息，从插件商店操作启停、卸载和卸载并删除。合成模型在指定步骤等待，真实检索用随包 Qdrant。已经进入检索时要求阻止变更并显示等待提示；变更后旧响应才发来工具调用时，要求明确返回未执行、原对话完成，且新旧对话后续请求均不再看到被撤下的工具。同一轮两次检索时，夹具在第二次嵌入请求到达后中断隔离实例。原工作区重启后，CLI 恢复同一 run 和 turn，断言新的 execution、已完成调用无重复、同源引用编号递增，并核对 SQLite 的来源记录。回执包含工具名、截图、运行事实和恢复回执。

同一命令追加 `--retry-policy`，会在两份相同的中断工作区上通过桌面“恢复”按钮做对照。两个隔离开发 catalog 的同版签名制品只切换 `knowledge_search` 的 `retry-read` 声明，其余角色、版本、源码和资料均相同。验收核对原调用、断点摘要、实际嵌入及模型请求数，并冷读原引用的编号和摘录。原始随包模式实例仍走既有 CLI 恢复验收。

两组都把已提交的原工具输出与中断前事件逐字核对，并在重载后以原消息 ID 打开同一条引用。兼容性对照也复用该断点。停机副本缺少原已启用插件，或通过正式 Skill 接口修改原 Skill 正文时，继续请求返回 409，运行保持原 execution，且没有新增推理或检索请求。热切换插件另验现行的活跃运行取消策略。


`pnpm exec tsx scripts/e2e/knowledge-plugin/import-uninstall.acceptance.mjs <ingestion|ocr|graph|rebuild>` 经正式上传或重建入口，在真实 Worker/检索索引任务触发模型 HTTP 后等待，从商店确认卸载。检查用户提示、请求取消、SQLite 终态及卸载后重启不再接单。发起测试数据的步骤用正式 API 或 IPC，卸载和确认从探针点击，不替代上传表单本身的验收。

`pnpm exec tsx scripts/e2e/knowledge-plugin/cleanup-crash.acceptance.mjs` 点击“卸载并删除”，确认合成目录已部分删除后强制结束自己的 Backend 和 Desktop。重启后把界面状态与安装记录、激活账本和指针、卸载标记、迁移、表和残留目录逐项对账，检查 SQLite 结构，再从界面重试。这只覆盖进程崩溃时的删除目录阶段：操作系统和磁盘缓存仍在；不等同于正常关机、虚拟机强断电或物理掉电，也不代表其他写入断点或平台已验收。

`pnpm exec tsx scripts/e2e/knowledge-plugin/reinstall-crash.acceptance.mjs <install|reinstall> <checkpoint>` 由探针准备新用户或卸载保留后的 profile；另起隔离进程调用正式随包安装与迁移编排，在实际写入点强杀，再打开同一 profile 的商店与知识库验证。共享断点：`after-stage`、`after-install-record`、`before-commit`、`before-pointer`（SQLite 已提交）、`after-pointer`。首次安装另外验证 `during-migration`；重装另外验证 `before-removal-marker`、`after-removal-marker`，保留重装不重跑迁移。未提交应仍能从商店安装；已提交应恢复激活，启用状态、SQLite、指针、卸载标记和文件须一致。这是进程崩溃回归，不把单独进程的精确断点写成从安装 IPC 点击触发的强杀。

`pnpm exec tsx scripts/e2e/knowledge-plugin/lifecycle-checkpoint.acceptance.mjs <checkpoint>` 从真实知识库界面创建测试库，停止 Desktop 后在同一隔离 profile 调用正式生命周期，并在精确写入点强杀验收子进程。支持 `uninstall-before-intent`、`uninstall-before-marker`、`uninstall-after-marker`、`cleanup-before-commit`、`cleanup-after-commit`。重新启动后从商店核对界面与 SQLite、激活记录、卸载标记和文件；清理最终事务未提交时，必须能从商店续清，事务已提交时不能出现假的“数据残留”。这些断点不模拟操作系统断电。

`pnpm exec tsx scripts/e2e/knowledge-plugin/upgrade-checkpoint.acceptance.mjs <case>` 从开发 catalog 安装当前版本、在真实界面建库并写入一份原文，再由 `scripts/e2e/plugin-remote/publishNewerDevPluginVersion.mjs` 在同一 catalog 上发布更高补丁版本：解压当前包、加一条合成迁移、重算 SHA512SUMS、重新打包并用开发密钥重签（序号 +1）。只改 `dist/dev-plugin-catalog` 这一构建输出，结束时恢复，服务下次启动也会整份重新生成，因此不需要独立检出。

- `during-migration`、`before-commit`、`before-pointer`、`after-pointer`：另起进程调用与商店“更新”相同的远程安装入口，在实际写入点强杀。未提交时重启后仍是旧版本且可用，再从商店更新；已提交时重启自动完成激活。新迁移只执行一次，旧迁移不重放。
- `store-update`：商店出现“更新”，点击后新版本激活、迁移完成、资料不变；需重启完全生效时按已安装版本判断，不再重复显示同一个更新。
- `rejected-migration`：新版本迁移失败，提示更新失败，旧版本、启用状态与资料完全不变。
- `removed-before-upgrade`：卸载保留数据后，从商店直接装上新版本并补跑新迁移。
- `artifact-missing`、`artifact-digest-mismatch`、`artifact-truncated`：服务器上缺包、同长度内容被改、尾部截断。更新被拒、旧版本与资料不变；发布方修好包后同一按钮重试成功。

该测试不使用实际新版安装器，也不模拟 OS 断电。

`pnpm exec tsx scripts/e2e/knowledge-plugin/large-cleanup.acceptance.mjs` 在已构建的磁盘 Renderer 探针里，以 20,000 个隔离文件检查占用显示、实际删除中点停与重试完成；不是 20,000 篇资料摄入或索引性能的证据。

`pnpm exec tsx scripts/e2e/knowledge-plugin/usage-cancellation.acceptance.mjs` 在 40,000 个隔离文件的实际扫描期间点「停止统计」，验证离开详情再返回不会自行重启扫描，重新统计后与 `du` 对账，且整个过程不改动资料。

`pnpm exec tsx scripts/e2e/knowledge-plugin/quit-during-install.acceptance.mjs` 用限速的开发 catalog 在下载途中退出，检查后台正常关停、不留安装临时目录，重新打开后能从商店装好。

`pnpm exec tsx scripts/e2e/knowledge-plugin/store-concurrency.acceptance.mjs` 在真实插件商店同时启停或重装知识库与 Slides，重复触发单个卸载确认，并用商店、知识库入口和持久化状态对账。同一窗口内事件并发不包含双窗口竞争，也不代表两个插件同时卸载。

## 真实旧版升级

知识库曾是核心功能（0.2.1 及更早）。实测已发布的 0.2.0 与 0.2.1：林芽云不提供模型，界面没有自定义嵌入入口，服务商目录的模型也没有嵌入路由，界面因此拒绝上传；0.2.x 用户能留下的知识库资料只有空知识库，以及旧版建库时按 1024 维预建的空 Qdrant 集合。经接口强行上传时，0.2.1 的摄入 worker 缺少 `@linnya/markdown-document-core/references`，0.2.0 的 worker 进度回报因 undefined 字段校验失败，两者都会令后台退出，文档停在 pending。

`legacy-upgrade/build-legacy-baseline.mjs --app <旧版可执行文件> --expect-version <x.y.z> --legacy-ingestion none|crashes|completes [--then-app … --then-expect-version …] --out <新目录>` 用正式旧版 App 生成旧资料，只经旧版正式 HTTP 接口操作并正常退出。`none` 只建库，即界面能做到的全部；`crashes` 用临时的本机回环 provider 强行上传，记录后台退出后的残留，再像用户那样重开旧版移除该 provider；`completes` 需要旧版能完成摄入，已发布版本做不到，只用于源码构建等资料。嵌入由 `legacy-upgrade/hashingEmbeddingFixture.mjs` 按词哈希生成，不需要服务商密钥。旧版 App 应来自 download.linnya.com 并按发布索引的 sha512 校验，生成的 profile 与 Workspace 只在本机保存，不提交。

`pnpm exec tsx scripts/e2e/knowledge-plugin/legacy-upgrade.acceptance.mjs <baseline目录>` 把基线复制进隔离探针（原件不改，结束时比对摘要），用当前源码 Host 与开发 catalog 启动。只有空库时不得自动下载，商店显示早期版本资料，用户安装后旧库仍在；有文档记录时后台自动安装，残留的处理中文档变为可理解的失败。两者都要求：旧版模型目录正常加载；在新版接入不同维度的嵌入模型后往旧库上传完成、检索命中；知识库页面显示旧库与文档；重启后 Qdrant 从运行时组件启动、结果不变；旧版装过的随包插件仍可用（同版本号不能换内容），新增的随包插件对老用户也默认装上。源码 Host 在这里代表新版本代码；正式候选包上的同一升级在 Mac 用 `legacy-upgrade/installed-upgrade.acceptance.mjs --app <候选 .app> --expect-version <x.y.z> --baseline <基线目录> --out <新目录>` 执行：复制旧资料到隔离目录，用已安装候选启动，检查版本、随包插件都换到安装包版本并启用、旧知识库仍在且空库不自动下载、正常退出；从正式 catalog 安装知识库依赖 catalog 重签，不在其中。Windows 在验收虚拟机上另行执行。
