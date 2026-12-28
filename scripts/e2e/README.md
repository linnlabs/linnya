# 前端端到端验收清单

按用户行为选场景见[业务验收入口](../../docs/development/acceptance-scenarios.md)。在 macOS 上按[构建与测试](../../docs/development/build-and-test.md)准备环境。套件串行运行，使用合成资料、独立 profile 和隐藏的 Desktop 探针。首次使用先按下文核对关键画面。

## 选套件和重跑

| 目的 | 在仓库根目录运行 |
| --- | --- |
| 日常快速验收 | `pnpm -s test:frontend:e2e`，默认 `--suite quick`，覆盖概览、Benchmark 历史、Canvas 图片、知识库、Base 侧栏和项目对话 |
| 按改动预览或运行 | `pnpm -s test:frontend:e2e --changed --list` 预览，去掉 `--list` 运行。按与 `origin/main` 的共同祖先以来的工作副本改动选择快速场景，见[选择规则与登记检查](./frontend-suite/README.md) |
| 预览完整清单、参数与本机缺少的条件 | `pnpm -s test:frontend:e2e --suite full --list`，只列计划 |
| 按插件跑 | `pnpm -s test:frontend:e2e --suite quick --plugin canvas`，支持 `base`、`canvas`、`knowledge`、`slides`，包含关联的跨插件场景 |
| 完整验收 | `pnpm -s test:frontend:e2e --suite full`，包含快速套件，增加大数据量、崩溃、升级、安装、平台等场景 |
| 重跑一个断点 | `pnpm -s test:frontend:e2e --suite full --plugin knowledge --case lifecycle-checkpoint-uninstall-after-marker` |

`--case` 使用清单首列的唯一名称，可以写多次，与套件和插件取交集。有一个名称没匹配上就报错。套件检查开发构建，选中磁盘制品场景时重新打包官方插件并准备资源，按需构建 CLI。同一检出共享这些制品，避免同时跑多份。各脚本负责自身业务断言、夹具和会话清理。

[本机开发 catalog](./plugin-remote/serve-dev-plugin-catalog.mjs) 每次启动都会从当前工作区重新打包所选插件。修改插件内容后，重启服务即可用原版本号下载新 ZIP。
所需的本机运行时组件可复用缓存。服务按打包回执 `runtime.json` 定位 ZIP 并核对大小与 SHA-512，缺失或不符时从已准备的本机运行时重新打包。

`--legacy-data` 只传同平台旧版生成的合成资料目录。Qdrant 故障注入须在限定的系统临时检出执行。安装态升级使用独立候选单独验收。Windows 场景需要[指定虚拟机与运行时](./knowledge-plugin/README.md)，仅在显式传 `--windows` 时连接。建议用 `--case knowledge-windows` 在干净候选上单跑，虚拟机内运行真实安装目录的桌面程序。

结束时逐条输出脚本、结果和用时，再汇总准备与总耗时。`summary.json` 保存版本、工作区变化、参数、像素统计、耗时及未执行原因。每个场景目录有 `run.log`，支持[验收证据协议](../test-runner/features/acceptance-evidence/README.md)的脚本还留有检查和附件。默认使用独立临时目录，可用 `ACCEPTANCE_EVIDENCE_DIR` 指定新的输出目录。退出码 0 表示所选项全部通过，1 表示运行、断言或基线检查失败，2 表示没有失败但仍有未执行项。`--list` 仅预览。

## 关键画面与基线

日常运行和 macOS 全量 `ci:local` 只读基线。缺图时保留候选图并报错，大小变化直接失败。相同尺寸用已有的 `sharp` 解码为 sRGB RGBA，逐像素比较四个通道。差异像素数超过该画面的 `maxPixels` 才生成带粉色标记的差异图。

关键画面由[隔离探针](../development/features/desktop-probe/README.md#命令)在 Electron 启动时固定 sRGB，避免换屏引入色彩转换误差。基线由同平台、同架构的各工作目录共用。旧版本按显示器配置合成的截图可能与 sRGB 基线不同，复核前先确认工作目录的启动引导一致。

1. 由做这次改动的开发者（包括 agent）核图确认。先运行 `pnpm -s test:frontend:e2e --suite quick`，逐张检查候选图、原图和差异图。首次建基线时核对已验收的画面。所有选中场景的业务断言都通过、没有跳过项，并且每处变化都能对应到已验收的改动，才可更新。无法解释的差异按缺陷排查，保留原基线。
2. 运行 `pnpm -s test:frontend:e2e --suite quick --update-baseline`，按需用 `--plugin canvas` 或 `--case` 缩小范围。交互终端核图后输入 `UPDATE`，其他输入取消。非交互运行须同时加 `--reason "已验收的改动及对应画面变化"`，用实际说明替换引号内文字。说明写入 `summary.json` 的 `baseline.reason`。不能通过管道传确认词。`--changed` 不允许更新。
3. 在对应改动的验收记录中保留新旧图和更新依据，去掉更新参数只读复验。基线按平台和架构放在 `~/.local/share/linnya/frontend-baselines/<平台>-<架构>/`，文件名为画面名加 `.png`。可用 `--baseline-dir <目录>` 指定匹配环境的本机或私有目录，和当次证据分开。字体、系统或 Electron 变化后先复测并核对。公共仓只存场景、规则与阈值。

截取固定窗口内已经完成业务加载的元素，排除日期、光标和无限动画。探针等字体就绪、有限动效和渲染帧稳定。首批 `benchmark-answer`、`canvas-card`、`canvas-reader`、`knowledge-preview` 各在同一台 macOS arm64 机器连续采样 5 次，相对各自首张的最大差异均为 0 像素，故上限为 0。新画面同样实测，先消除抖动源再定阈值。普通诊断截图不参与跨次比较。

## 侧栏过渡逐帧验收

[`base-sidebar`](./base-plugin/sidebar-overflow.acceptance.mjs) 在每个实际渲染帧中等到表格处理本帧的尺寸通知后再读视口。直接在 `requestAnimationFrame` 中读取会早于 `ResizeObserver`，可能把详情浮起前的临时布局计作溢出。详情打开时还会按 60 Hz、120 Hz 的时间点分别推进右栏宽度过渡，覆盖一步跨过浮起临界宽度和提前一帧浮起的路径。`detail-right-60Hz`、`detail-right-120Hz` 附件保留每个时间点的视口宽与滚动宽。任一帧横向溢出都失败。

## 脚本盘点

[套件清单](./frontend-suite/definitions/scenarios.mjs)声明筛选、参数和关键画面，[执行入口](./frontend-suite/run.mjs)生成本次计划。下表路径相对本目录，省略 `.acceptance.mjs`。直接表示脚本已有默认场景，编排表示入口需要提供参数、模式或构建前置，专项表示需要独立环境或材料。

| 脚本 | 接入方式与检查范围 |
| --- | --- |
| base-plugin/grid-flicker | 直接，表格滚动、选择和重绘 |
| base-plugin/sidebar-overflow | 直接，审阅、详情、汇总菜单与侧栏收放 |
| bundled-plugins/document-projection | 编排，随包 Slides 开关与 Canvas 文档投影，先准备磁盘制品 |
| bundled-plugins/fixed-read-run-isolation | 编排，Canvas、Slides 各走停用和卸载，含冷启动 |
| canvas-plugin/bundled-lifecycle | 编排，随包画布启停、重启、重装 |
| canvas-plugin/document-fade | 直接，长文卡换稿叠化期间未变文字的亮度不掉档 |
| canvas-plugin/managed-images | 适配，复用首开和锁定阅读两张图比对，继续验证改宽落盘 |
| conversation-live/benchmark | 新增，按 Benchmark 回执打开历史并核对合成回答 |
| conversation-coordination/coordination | 直接，主控派活、决策卡转交、总览就地选定、唤醒收尾，另核对审批与提问计数 |
| conversation-live/live-run | 直接，回环模型的长轮次、审批和暂停，已有独立 CI |
| custom-models/desktop | 直接，本机协议服务、注册和取消 |
| editor/block-history | 直接，小文档和 1503 块 Markdown 来回切换后，从首块菜单记录版本、打开唯一的并排历史并退出 |
| knowledge-index/desktop | 直接，重建、失败、取消与恢复 |
| knowledge-plugin/agent-lifecycle | 编排，默认及 retry-policy 对照 |
| knowledge-plugin/cleanup-crash | 直接，删除合成目录中途强杀 |
| knowledge-plugin/default-install | 编排，干净与遗留资料的默认安装，先准备磁盘制品 |
| knowledge-plugin/desktop | 适配，开发与磁盘两种 Renderer 的摄入、检索和启停，开发模式比对已保存内容 |
| knowledge-plugin/import-uninstall | 编排，摄入、OCR、图谱和重建中卸载 |
| knowledge-plugin/large-cleanup | 编排，磁盘制品，清理 2 万个合成文件 |
| knowledge-plugin/legacy-upgrade | 专项，需要同平台旧版生成的合成基线 |
| knowledge-plugin/legacy-upgrade/installed-upgrade | 专项，还需要安装候选和预期版本，独立桌面验收 |
| knowledge-plugin/lifecycle-checkpoint | 编排，卸载 3 个、清理 2 个写入断点 |
| knowledge-plugin/parallel-lifecycle | 直接，同一主窗并发卸载与启用 |
| knowledge-plugin/qdrant-startup-fault | 专项，缺二进制和存储异常仅能在脚本限定的临时检出注入 |
| knowledge-plugin/quit-during-install | 编排，磁盘制品，安装中退出再重试 |
| knowledge-plugin/reinstall-crash | 编排，首次安装 6 个、重装 7 个写入断点 |
| knowledge-plugin/startup-failure | 编排，开发与磁盘模式的故障隔离 |
| knowledge-plugin/store-concurrency | 编排，磁盘制品，多插件并发与重复操作 |
| knowledge-plugin/surfaces | 直接，项目关联、菜单和停用撤销 |
| knowledge-plugin/upgrade-checkpoint | 编排，迁移强杀、正常更新、回滚、坏包重试共 10 条 |
| knowledge-plugin/usage-cancellation | 编排，磁盘制品，4 万个合成文件扫描、取消和对账 |
| knowledge-plugin/windows | 专项，macOS 控制已登录的 Windows VM，需 SSH、CRT 和干净候选 |
| plugin-remote/stateful-upgrade | 直接，本机 catalog 的有状态 Canvas 升级 |
| plugin-remote/version-transition | 编排，Canvas、Slides 分别升级 |
| project-conversations/desktop | 适配，等待按需加载的概览页签挂载后验证项目隔离、搜索、排序和迟到响应 |
| scheduled-tasks/command | 编排，先构建，合成脚本，本地命令任务的状态与提示，见[定时任务](./scheduled-tasks/README.md#本地命令) |
| scheduled-tasks/folder | 编排，构建 CLI，用户启用、文件变化合并、暂停与目录收件，见[目录触发](./scheduled-tasks/README.md#收件箱和外部命令) |
| scheduled-tasks/registration | 编排，真实终端、接收插件、预览启用与重启后的回执，见[来件登记](./scheduled-tasks/README.md#收件箱和外部命令) |
| scheduled-tasks/inbox | 编排，构建 CLI，回环模型、项目收件、总览筛选和已有对话引用，见[收件箱](./scheduled-tasks/README.md#收件箱和外部命令) |
| scheduled-tasks/ui | 编排，先构建，回环模型和三个时钟场景，见[定时任务](./scheduled-tasks/README.md) |
| shell-tool/sandbox-utility-process.e2e.mjs | 直接，macOS 上验证 Slides 使用的沙箱预热交接、空闲进程被杀后的冷启动、取消、超时与进程身份。单跑用 `pnpm run test:shell-tool:sandbox-utility-process` |

另有 `knowledge-index/qdrant-config.acceptance.ts` 需要当前平台的 Qdrant 可执行文件，`conversation-streaming/run-scroll-glide.mjs` 使用独立隐藏 Electron，两者都以退出码和日志报告。知识库的文件数不能当作同等篇数的索引吞吐量，断点与平台准备见[知识库验收](./knowledge-plugin/README.md)。

[项目导航 Electron 场景](../../docs/development/acceptance-scenarios.md#首批场景)仍单独运行，默认使用探针的隐藏窗口和系统调用隔离。macOS 下保留标准程序身份并检查前台焦点与进程树。独立 Shell、打包与更新测试、真实供应商调用和纯查询性能测试各有自己的入口。探针自身的玩具测试、长时间空闲和可见窗口测试见[探针说明](../development/features/desktop-probe/README.md)。
