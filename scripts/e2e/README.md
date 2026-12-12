# 前端端到端验收清单

本目录的界面验收使用合成资料、独立 profile 和隐藏窗口。选场景先看[业务验收入口](../../docs/development/acceptance-scenarios.md)。单条场景的业务断言、夹具和清理仍由原脚本负责。下表路径相对本目录，省略 `.acceptance.mjs`。直接表示脚本已有默认场景，编排表示入口需要提供参数、模式或构建前置，专项表示需要独立环境或材料。

| 脚本 | 接入方式与检查范围 |
| --- | --- |
| base-plugin/grid-flicker | 直接，表格滚动、选择和重绘 |
| base-plugin/sidebar-overflow | 直接，审阅、详情、汇总菜单与侧栏收放 |
| bundled-plugins/document-projection | 编排，随包 Slides 开关与 Canvas 文档投影，先准备磁盘制品 |
| bundled-plugins/fixed-read-run-isolation | 编排，Canvas、Slides 各走停用和卸载，含冷启动 |
| canvas-plugin/bundled-lifecycle | 编排，随包画布启停、重启、重装 |
| canvas-plugin/managed-images | 直接，受管图片首开、锁定阅读和改宽落盘 |
| conversation-live/benchmark | 新增，按 Benchmark 回执打开历史并核对合成回答 |
| conversation-live/live-run | 直接，回环模型的长轮次、审批和暂停，已有独立 CI |
| custom-models/desktop | 直接，本机协议服务、注册和取消 |
| knowledge-index/desktop | 直接，重建、失败、取消与恢复 |
| knowledge-plugin/agent-lifecycle | 编排，默认及 retry-policy 对照 |
| knowledge-plugin/cleanup-crash | 直接，删除合成目录中途强杀 |
| knowledge-plugin/default-install | 编排，干净与遗留资料的默认安装，先准备磁盘制品 |
| knowledge-plugin/desktop | 编排，开发与磁盘两种 Renderer 的摄入、检索和启停 |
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
| scheduled-tasks/ui | 编排，先构建，回环模型和三个时钟场景，见[定时任务](./scheduled-tasks/README.md) |

另有 `knowledge-index/qdrant-config.acceptance.ts` 需要当前平台的 Qdrant 可执行文件，`conversation-streaming/run-scroll-glide.mjs` 使用独立隐藏 Electron，两者都以退出码和日志报告。知识库的文件数不能当作同等篇数的索引吞吐量，断点与平台准备见[知识库验收](./knowledge-plugin/README.md)。

旧 `conversation-navigation/run-electron-conversation-navigation-e2e.mjs` 可能抢焦点，继续单独验收。独立 Shell、打包与更新测试、真实供应商调用和纯查询性能测试各有自己的入口。探针自身的玩具测试、长时间空闲和可见窗口测试见[探针说明](../development/features/desktop-probe/README.md)。
