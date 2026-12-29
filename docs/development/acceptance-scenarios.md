# 业务验收入口

先按用户行为选择已有入口，再读对应 owner。这里是少量高价值回归的索引，不是另一套测试框架，也不是整包发布认证。命令都在当前 checkout 根目录运行；首轮先按[构建与测试](./build-and-test.md)准备依赖。改过 Backend 时，探针会检查构建新鲜度；独立 Electron E2E 则按对应 package script 准备产物。

## 前端端到端套件

`pnpm -s test:frontend:e2e --suite quick` 重跑下面的常规场景。加 `--case` 和场景名可单跑。首次确认截图、按插件选择、查看差异与退出码见[脚本清单](../../scripts/e2e/README.md)。

| 用户行为 | 快速场景 | 检查内容 |
| --- | --- | --- |
| 打开项目概览、调整列宽、打开文稿 | `overview` | 知识库导航、菜单、列宽跟手和 Slides 打开 |
| 阅读 Benchmark 生成的历史对话 | `benchmark` | [Benchmark CLI](../../apps/linnya-benchmark/README.md) 连接隔离实例，按结果里的会话 ID 打开，核对合成回答的标题、强调、列表并比对正文截图。回环回答只验证展示与历史回读 |
| 在画布中打开图片、锁定阅读并改宽 | `canvas-images` | 卡片和阅读区各比对一张，另核对放大和保存 |
| 向知识库上传资料、检索并预览 | `knowledge-desktop` | 真实摄入、检索、启停和已保存内容截图 |
| 收放 Base 侧栏 | `base-sidebar` | 审阅、详情与汇总菜单的可用性 |
| 切换项目并搜索对话 | `project-conversations` | 项目隔离、排序和异步返回时的列表状态 |

`pnpm -s test:frontend:e2e --suite full --list` 同时列出长对话、网格重绘、插件升级与重启、万级文件、写入断点、Windows 虚拟机等专项。加 `--plugin knowledge` 等条件可筛出相关变体。外部条件不足时会列为未执行。安装包和可见窗口的单独验收见对应脚本说明。

## 首批场景

| 用户行为 | 最小夹具和必须成立的结果 | 自动化入口 | Owner |
| --- | --- | --- | --- |
| 从有文件的项目新建空项目，展开后再删除 | 两个独立项目、一个打开的文件及项目内对话。新项目不带旧文件；空历史展开不先撑高再回跳；删除只清理目标项目的对话及关联数据，不能把它们移到顶层。 | 项目导航 Electron 场景 `project-creation`；已有 `test:conversation-resource-link:electron` 还串联删除；后端级联与前端状态见下面定向命令。 | [项目生命周期](../../src/domains/projects/README.md)、[删除编排](../../src/app-hosts/linnya/application/project-deletion/README.md) |
| 两篇对话同时运行时来回切换、向上阅读、展开再收起过程、批准命令 | 隔离 Desktop，外部模型换成按会话计步的本机回环脚本，Agent、工具、持久化、SSE 与 Renderer 全走真实链路：一篇先跑完一轮再开 100 步的长轮次并停在运行中，另一篇同时运行。切回长轮次限时出现正文、用时按本轮真实开始时间算；另用状态行实际格式化结果核对 59、60、61 秒；向上滚出现回到底部按钮、点击后回到底部；两篇来回切换 6 次每次限时出现正文；停在中段时本轮结束并收起过程，按钮与离底距离一致；已结束的长轮次展开过程后出现按钮、原地收起后列表同步到收起后的行；命令等批准时切走再切回，审批卡仍在、用时照常累计，点“允许本次”后本轮跑完。记录首次发送、工具调用和回答的入场次数，重载后再打开、切换历史对话，已有消息不重播。全程 Renderer 无异常。 | `pnpm run test:conversation-live`；CI 为 Conversation Regression 工作流，`ci:local` 全量也会跑。虚拟列表在一轮刷新内连续两次同步选项、第二次行数变少的时序由 `useTanstackConversationVirtualizer.spec.ts` 钉住，界面场景难以稳定造出。 | [Conversation 虚拟化](../../apps/renderer/domains/conversation/docs/conversation-virtualization.md)、[运行状态行](../../apps/renderer/domains/conversation/shared/execution-presentation/README.md) |
| 让主控派出一件活，在总览看完对比图并选定方案，主控自己收尾 | 隔离 Desktop，外部模型换成本机脚本，一个脚本分别扮演主控与被派对话；命令、沙箱、SQLite、后台起轮和界面走真实链路。用户发一句话后主控派活并结束本轮；被派对话生成两张图并提交决策卡；主控被叫醒、读卡、附意见转交；总览待办为一件，就地展开能看到两张图并选定；答复送回原对话，做完后主控再次被叫醒。派活、答复和唤醒各轮都用用户选的模型。另核对审批卡先写用途再给命令原文，审批和提问各计一件；用户说全都同意时，核对清单确认一次，确认前不改任何东西，确认后按推荐项记为用户的决定。 | `pnpm exec tsx scripts/e2e/conversation-coordination/coordination.acceptance.mjs`，已登记在完整套件。转交、重复答复、停止、权限上限、名额和重启的分支由 `flow.decision-loop`、`flow.delegation`、`flow.delivery` 三组 SQLite 集成测试覆盖。 | [主控派活](../../src/app-hosts/linnya/application/conversation-delegation/README.md)、[决策卡](../../src/app-hosts/linnya/application/conversation-decisions/README.md)、[总览](../../src/app-hosts/linnya/application/workbench/README.md) |
| 给项目指定本地文件夹，让 Agent 在里面工作 | 真实磁盘和 SQLite。界面选的位置经核对后保存，不能选的说明原因；Agent 收到位置，文件夹不见了如实告知；标准权限的命令能在里面写，写不到它外面，也写不了其中会被别的程序自动执行的文件。命令行不能改它。 | `pnpm exec vitest run src/domains/projects/features/local-folder src/electron-main/ipc/handlers/projects src/app-hosts/linnya/adapters/flow/__integration-tests__/flow.project-metadata.sqlite.integration.test.ts src/infra/adapters/command-runtime/macos/__tests__/macOsLocalFolderSandbox.integration.test.ts`；弹窗见 `CreateProjectModal.localFolder.integration.test.ts`。 | [项目](../../src/domains/projects/README.md#本地文件夹) |
| 打开长对话、向上翻历史、切换模型 | 带工具结果的对话和独立于消息窗口的上下文估算。显示当前模型的用量；上翻历史不清空；加载态、失败态和重新估算不互相冒充。 | `projectContextWindowUsage.test.ts`、`ContextWindowUsageDropdown.integration.test.ts`；涉及后端读取还跑 `sqliteUiMessagesReader.test.ts`。界面时序使用隔离探针，不把展示投影测试当作全链路估算验收。 | [上下文用量](../../apps/renderer/domains/conversation/features/context-window-usage/README.md) |
| 接受文档修订，再关闭重开 | 一篇带嵌套格式、引用、未保存编辑和 pending 修订的文档。接受只改变提议部分，格式与块身份保留，重读仍有效；冲突失败不丢正文或 pending。 | `pendingRevisionApplyService.test.ts`、`pendingInsertEditorIdentity.integration.test.ts`。修改解析器或编辑器时再补相应 owner 测试与探针视觉验证。 | [Markdown](../../src/domains/markdown/README.md) |
| 画布长文卡连续换稿 | 隔离项目中创建长文并添加到画布，取消选中后两次改标题。连续采样实际卡面，必须看到标题叠化中间帧，未改动的段落平均亮度偏移不超过 2 级（0–255）。保存时间序列和前、中、后截图，重跑无需打开开发录制。 | `node scripts/e2e/canvas-plugin/document-fade.acceptance.mjs` | [画布内核](../../packages/plugins/canvas/src/renderer/kernel/README.md) |
| 快速拖动侧栏或表格列 | 独立项目和可见分隔线。逐步拖动采样必须跟手；结束宽度正确、期间不跟手仍算失败；重启后偏好保留。 | 项目导航 Electron 场景 `sidebar-resize`；`test:desktop-probe:real` 覆盖真实概览列宽。不要只比较起点和终点截图。 | [Desktop 探针](../../scripts/development/features/desktop-probe/README.md) |
| 自定义嵌入、重排、OCR、生图、语音识别模型 | 隔离设置页和官方协议本机 HTTP fixture。从每类模型自己的设置页添加，只出现在该页；测试与保存分离，错误/主动取消保留草稿并中止实际请求；保存、详情重开、用途选择和刷新后目录/绑定保持。不得把模拟当成真实供应商质量认证。 | `pnpm exec tsx scripts/e2e/custom-models/desktop.acceptance.mjs`；协议/重启持久化见 `customCapability*.integration.test.ts`。 | [Custom API onboarding](../../src/app-hosts/linnya/application/custom-api-onboarding/README.md) |
| 知识库摄入、检索与启停 | 隔离 Desktop 的正式 Backend 插件、3 条生产 Worker、Qdrant 与官方协议合成服务；Markdown、PDF OCR、静态图片落盘可读，图谱与检索完成，停用撤销入口且保留原文，再启用与正常删除可用。 | `pnpm exec tsx scripts/e2e/knowledge-plugin/desktop.acceptance.mjs`；不等同于模型供应商质量或安装包验收。 | [知识库](../../packages/plugins/knowledge/README.md) |
| 知识库自己的元数据损坏 | 新建两份合成项目/对话，仅在探针自己的数据库注入 SQLite 写入故障；App 仍就绪且两个对话可见，知识库入口显示明确通知；修复后停启恢复，退出无残留。 | `pnpm exec tsx scripts/e2e/knowledge-plugin/startup-failure.acceptance.mjs`。Host 主库迁移失败属于另外的必需启动门禁。 | [知识库运行时](../../packages/plugins/knowledge/README.md#激活任务与恢复) |
| 插件生命周期并发 | 通过隔离 Desktop 的真实 Preload 同时发出知识库与 Slides 卸载，及同一插件的卸载和启用请求，检查商店、侧栏和 SQLite 状态一致。 | `node scripts/e2e/knowledge-plugin/parallel-lifecycle.acceptance.mjs`；主窗只有一个，两个请求不是两个窗口。 | [插件生命周期](../plugins/guides/14-lifecycle.md) |
| 后台异常后关闭 App | 仅对测试自己启动的后台/受管进程制造异常。关闭不能静默卡住；存储准备失败允许重试；退出后自有进程无残留。 | `createMainWindowCloseLifecycle.integration.test.ts`、`createWindowClosePreparationHost.integration.test.ts`；进程所有权变更还跑 `test:shell-tool:production-app-owner-close`。探针看管器异常不等同于产品后台异常。 | [Electron Main](../../src/electron-main/README.md)、[Shell 运行合同](../../src/tools/commands/shell/README.md) |

项目与文档的定向命令：

知识库场景默认使用开发插件入口。验证完整 Renderer artifact 时，先按正式构建流程准备 `extraResources/plugins`，再设置 `KNOWLEDGE_PLUGIN_MODE=bundled` 运行同一摄入场景；回执记录实际模式和加载入口。开发模式不能代替随包插件验收。

```bash
pnpm exec vitest run src/app-hosts/linnya/application/project-deletion/__tests__/projectDeletion.integration.test.ts apps/renderer/app/layout/orchestration/projectDeletion.integration.test.ts apps/renderer/app/layout/orchestration/openProjectWorkspaceFromSidebar.test.ts
pnpm exec vitest run apps/renderer/domains/conversation/features/context-window-usage/functions/projectContextWindowUsage.test.ts apps/renderer/domains/conversation/features/context-window-usage/ui/ContextWindowUsageDropdown.integration.test.ts src/app-hosts/linnya/adapters/persistence/event-store/ui-projection/__tests__/sqliteUiMessagesReader.test.ts
pnpm exec vitest run src/domains/markdown/features/pending-revisions/orchestration/__tests__/pendingRevisionApplyService.test.ts src/domains/markdown/features/pending-revisions/orchestration/__tests__/pendingInsertEditorIdentity.integration.test.ts
pnpm exec vitest run src/electron-main/app-lifecycle/orchestration/createMainWindowCloseLifecycle.integration.test.ts src/electron-main/app-lifecycle/orchestration/createWindowClosePreparationHost.integration.test.ts
```

项目导航 E2E 共用正式启动入口，按需选择场景。

```bash
pnpm exec cross-env LINNYA_CONVERSATION_E2E_SCENARIO=project-creation pnpm run test:conversation-navigation:electron
pnpm run test:conversation-resource-link:electron
pnpm exec cross-env LINNYA_CONVERSATION_E2E_SCENARIO=sidebar-resize pnpm run test:conversation-navigation:electron
```

项目导航 Electron 场景默认使用 [Desktop 探针](../../scripts/development/features/desktop-probe/README.md)的隐藏窗口。macOS 下保留标准程序身份，采样确认验收进程没有取得系统焦点，退出后检查进程树。`resource-link` 核对请求定位的两个文件路径，不打开系统文件管理器。`sidebar-resize` 分别检查 80 个夹具项目与视口内的项目行，逐帧比对侧栏和标题栏宽度，再重启 Desktop 验证偏好恢复。

新增回归优先复用已有业务夹具、正式 CLI/导航和探针动作，不再添加固定睡眠或另一套点击 DSL。

## 证据和收尾

项目概览、通用菜单、表格拖动或探针本身的改动，先运行 `pnpm -s probe accept overview`。
标题栏、侧栏宽度、更新入口或界面文案长度的改动，运行 `pnpm -s probe accept header`，按侧栏宽度、语言、更新状态、全屏和窗口宽度组合扫标题栏几何不变量；断言读元素矩形，截图只作证据。
侧栏收放、正文随侧栏变宽变窄的改动，运行 `pnpm -s probe accept sidebar-toggle`，检查侧栏右缘、标题栏侧栏延伸与正文左缘逐帧重合（含途中反向），有更新入口时标题栏主窗格不盖住入口、只移动一次，以及点按钮不拿走编辑器的焦点和光标、键盘操作时焦点留在按钮上。
斜杠菜单、@ 引用、建议菜单外壳或共享下拉动效的改动，运行 `pnpm -s probe accept suggestion-menu`，逐帧检查只有一层进场效果和锚点位置，并用真实按键检查焦点、筛选、连续敲字时菜单不塌缩、没有匹配时的提示与回车、选中、Esc 与点别处关闭。
冷启动、首动效或统一性能观测与预算相关改动，运行 `pnpm -s probe accept perf`，在隐藏隔离窗口采集冷启动各阶段耗时、首帧、LoAF 归因与首开/二开指标，并按 Host/插件既有预算定义输出结构化 JSON 与验收清单。
这一命令已经自动生成具名业务断言、截图、菜单定格、逐步拖动采样、操作步骤和进程清理结果。
其他业务仍按上表选择对应入口；不要把概览场景通过当成对话、文档编辑或数据迁移已验收。
新场景复用[验收证据](../../scripts/test-runner/features/acceptance-evidence/README.md)及探针动作，自动保存附件，不再手工复制截图。

涉及数据丢失/误改、启动退出阻断或反复复发的 bug，补一轮反向证据：同一测试在旧实现上必须发生目标行为断言失败，
再在修复后通过。先保持新测试与夹具不变，只切换要验证的实现；编译失败、进程启动失败或跳过不能算复现。
Vitest 可加验收 reporter 导出具体断言及错误类型；旧实现的执行也应在自己拥有的工作区或登记的临时 checkout 内，结束恢复源码。

每次结果至少记录被测 commit、未提交源码摘要、具体场景/夹具、命令、退出状态以及日志和必要截图路径。拖动/动效保留原始采样，持久化用正式读取结果断言。截图负责检查视觉，不能替代业务数据正确性；源码变化后旧结果不能当作新候选已通过。索引本身不表示这些场景已经在当前候选执行。

只在独立测试数据内创建、删除和制造故障，不写日常 `_dev_data`，不依赖相邻 checkout。探针成功后先保存必要截图/日志，再 `stop --clean`；失败先 `stop` 保留复现现场，定位完成后仅回收自己这次实例；探针验收辅助（`probeAcceptance.mjs`）在失败时还会把实例的看管、Vite、Desktop 与 Renderer 日志放进证据，CI 机器销毁后仍能查。忘记回收的已停止实例超过 3 天未用，会在同一 worktree 下次 `probe up` 时自动回收（截图与证据先归档保留 30 天），也可用 `probe prune` 手动执行，见[探针说明](../../scripts/development/features/desktop-probe/README.md)。原生系统对话框、签名、安装、更新与 Windows 行为仍走各自平台验收。
