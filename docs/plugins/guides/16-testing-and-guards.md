# 16 · 测试、验收与守卫

> 适用场景：新插件上线前的验收；配置边界守卫；防止架构回潮。

## 新插件最小验收

新增官方插件时，至少需要证明：

- `plugin.json` 能通过 `parsePluginManifest`；包内 shared meta、backend contribution meta、插件
  `package.json` 与 manifest 不漂移，Host 不持有第二份业务 meta。
- backend/renderer entry 产物存在且可由 loader 加载。
- 含 Vue renderer 的插件必须把 `vue-tsc --noEmit -p tsconfig.json` 纳入插件
  `typecheck`；`tsc` 不检查 `.vue` 模板和 `<script setup>`
  绑定，不能单独作为 renderer 类型验收。包内测试另建 `tsconfig.tests.json` 并串联进同一
  `typecheck`，不放宽 strict，也不修改生产 `tsconfig.json` 的检查范围。
- 商店列表可见的插件必须有详情链路验收：active artifact 正常时读取 active
  manifest；missing 时读取 bundled manifest；`enabled` / `disabled` 但 active
  artifact 暂缺时回退 bundled manifest，且
  `details`、`releaseNotes`、`skills`、`agents`
  等展示字段不退化成只有版本和开发者。
- 启用时贡献的 tool、agent、document type、IPC 正常工作；插件私有工具的
  `toolClasses`、decorator `toolNames`、agent `availableTools`
  有契约测试防漂移；agent 的 `config.skill.requiredSkills`
  必须能在插件随包 skill 资源中找到。
- **停用/卸载后**：创建、写入、打开入口正确收缩；工具/agent/skill 从模型可见面消失；已有文件不丢失、read/grep 走快照可读。
  Host 侧的通用合同由 `src/app-hosts/linnya/plugin-registry/__tests__/plugin-uninstall-surface.integration.test.ts`
  覆盖（真实插件状态表和真实卸载流程：工具、Agent、子代理类型、随包 skill 与专属运行效果在卸载后收起、
  重启不复活、卸载残留的启用记录不生效、重装后恢复），卸载前的运行资源收口见 `plugin-removal-drain.test.ts`；
  插件自己的入口、在途调用与历史对话由下面“极端情况验收”的 A、C 两类负责。
- `read_file(view="document")` / 普通 read/grep/VFS / workspace
  metadata 至少用一个 fake plugin doc
  type 验证：Host 不在 hook 前用核心类型白名单拦截。
- renderer contribution 必须有失败回滚测试：注册中途失败不留半注册 document
  type/tool card/Agent 选择；`activate()` 抛错不留 CSS 和贡献残影；`deactivate()`
  清理 port/cache。
- `plugin:invoke` 必须覆盖 typed
  diagnostic：missing、disabled、permission_denied、missing_handler、crash、validation。
- 如有数据库表：plugin migration 严格递增、升级失败回滚、`ownedTables`
  与真实 DDL 一致；官方插件必须进入 `official-plugin-db-contract` 契约测试。
- 如有独立 artifact 升级：覆盖 active 写失败、backend 加载失败回滚、启动 reconciliation，断言
  `installed_plugins`、`plugin_active_versions`、`active.json` 三者事实一致。
- artifact 上传前后能校验 manifest、sha512、entry、renderer 浏览器产物、Vue
  contribution 图标、manifest 声明的展示资源，以及有序 renderer stylesheet 清单与 disk/zip/checksum
  中 CSS 文件集合完全一致。
- R2 smoke 或等价外部安装测试覆盖真实下载、解包、激活、迁移和状态写回。
- 插件专属的二进制或运行时（manifest `requiresRuntimes`）不随 Host 安装包分发：
  `scripts/build/functions/__tests__/productionPackageContract.test.mjs` 从全部官方插件 manifest 派生运行时名单，
  断言 electron-builder 的 extraResources/extraFiles 里没有它们。

## 交付可重跑的插件界面验收

1. 在 `scripts/e2e/<插件名>-plugin/` 交付 `*.acceptance.mjs`。复用[隐藏 Desktop 探针](../../../scripts/development/features/desktop-probe/README.md)和[验收证据协议](../../../scripts/test-runner/features/acceptance-evidence/README.md)。用独立 profile、合成资料和回环服务完成一条用户操作，核对界面与持久状态，失败时保存现场，结束时只回收自己的进程。
2. 在[前端套件清单](../../../scripts/e2e/frontend-suite/definitions/scenarios.mjs)登记唯一场景名、插件、脚本、参数及所需制品。日常主路径放快速套件，昂贵场景和故障断点放完整套件。每个变体单独计时，复用脚本的断点定义。跨插件场景列全涉及的插件。外部环境不满足时让计划说明未执行原因。
3. 选择能暴露排版或内容回归的稳定区域。固定窗口，等待业务完成后用 `acceptance` 的 `screen` 取图，以唯一画面名对应清单。连续跑 5 次，记录尺寸和相对首张的差异像素，消除字体、动画和动态内容干扰后确定上限。截图与业务断言一起保留。复核和更新按[基线流程](../../../scripts/e2e/README.md#关键画面与基线)执行，公共仓不提交验收截图。
4. 用 `pnpm -s test:frontend:e2e --suite full --plugin <插件名> --list` 核对清单，实跑快速场景和本次涉及的完整场景。交付各项耗时、通过或未执行原因和差异证据。同步更新[脚本盘点](../../../scripts/e2e/README.md#脚本盘点)与[业务验收入口](../../development/acceptance-scenarios.md)。下列极端情况仍需按适用范围逐项验收。

## 合入前的极端情况验收

单元和契约测试证明规则，真人会遇到的是规则之间的缝。每个官方插件合入 main 前，用 Desktop 探针在隔离实例里
模拟真人操作跑完下面八类；跑不到的类别要在工作项里写明理由（例如插件没有后台任务，C 类只验工具在途）。
“通用”是全插件共用、已进入 CI 的测试；“参考”是知识库插件的同类验收脚本，新插件照着为自己的入口和数据写一份。

| 类别 | 要证明的事 | 通用测试 | 参考（知识库，`scripts/e2e/knowledge-plugin/`） |
| --- | --- | --- | --- |
| A 界面联动 | 安装、卸载、启停后，侧边栏、商店、文档入口、对话里的工具与 skill 同步出现或消失 | `plugin-uninstall-surface.integration.test.ts`、`enabled-runtime.test.ts`、`pluginStorePresentation.test.ts` | `surfaces.acceptance.mjs`、`agent-lifecycle.acceptance.mjs` |
| B 中途杀进程 | 安装、迁移、卸载、清理的每个写入点被强杀后重启，安装记录、激活指针、迁移账本、表与目录对得上，并能从界面重试 | `pluginLifecycleContract.test.ts`、`activatePluginVersionWithMigrations.test.ts`、`reconcilePluginActiveVersions.test.ts` | `reinstall-crash`、`lifecycle-checkpoint`、`cleanup-crash`、`upgrade-checkpoint` |
| C 运行中变更 | Agent 运行中、后台任务进行中停用或卸载：在途调用的去留有明确提示，旧对话可继续，新旧请求都不再看到被撤下的工具 | `plugin-removal-drain.test.ts`、`enabled-runtime.test.ts`（撤回在途调用） | `agent-lifecycle.acceptance.mjs`、`import-uninstall.acceptance.mjs` |
| D 大数据量 | 真实规模的资料下，清理、统计、取消与续做可用且对账一致 | — | `large-cleanup.acceptance.mjs`、`usage-cancellation.acceptance.mjs` |
| E 依赖失败与恢复 | 依赖进程起不来、权限或占用、磁盘满、坏包、反复失败重试，提示可理解且恢复后能继续 | `pluginDataCleanup.test.ts` | `qdrant-startup-fault.acceptance.mjs`、`windows.acceptance.mjs`（占用与满盘） |
| F 并发 | 多插件、同插件的重复或交错操作不互相覆盖状态 | `pluginLifecycleSerialExecutor.test.ts` | `store-concurrency.acceptance.mjs` |
| G 升级与回滚 | 随应用或远程升级、迁移失败回滚、卸载后手动重装，旧资料与账本保留 | `pluginLifecycleContract.test.ts`；`smoke:plugins:official:artifact`（安装包级安装、启停、卸载、阻止自动装回、重装） | `upgrade-checkpoint.acceptance.mjs`、`legacy-upgrade.acceptance.mjs`、`quit-during-install.acceptance.mjs` |
| H 乱序探索 | 把 A–G 的操作打乱顺序再走一遍，确认没有只在固定顺序下成立的假设 | — | 知识库按 A–G 分组乱序留证 |

## 守卫与 smoke（命名约定）

Renderer UI 相关变更先运行 `pnpm run test:renderer-ui-package-gate`：它覆盖 package 独立
typecheck/行为测试/style audit/真实 tarball consumer、旧 shared 引用永久锁零、官方插件 peer/manifest range、
兼容 minor/不兼容 major、Host external 和 stylesheet/loader 对账。插件新增 package 公开入口消费后，还必须运行对应
renderer build 和 `smoke:plugin:<id>:artifact`，证明最终 JS 已改写到 `plugin://host/renderer-ui/*`，artifact 没有复制
package CSS、token 或 Vue runtime。版本发布遵循 Renderer UI
[发布检查表](../../../packages/renderer-ui/docs/release-checklist.md)。

进入默认发布面的官方插件，build/package/smoke/upload 脚本必须与
`scripts/release/plugin-release-targets.mjs` 同步，避免某个插件只有源码包、没有进入 artifact/seed 生命周期。公共目标由该文件静态声明；下游组合根通过插件 owner 的发行元数据发现额外目标，Core 不保存其 ID。边界守卫使用单一入口表达“官方插件边界必须整体一致”；artifact
smoke 仍保留单插件入口，便于定位发布形态问题。

- `guard:agent-boundary` — 全仓 Agent 与插件包边界守卫（包内不 import
  host 内部、包外不 deep import 插件内部）。
- `guard:host-plugin-id` — Host 生产源码（`src/`、`apps/renderer/`）不得以插件身份引用具体插件 ID：
  与 `pluginId` 比较、plugin 调用参数或属性值、`plugins/<id>` 路径与 `plugin://<id>` 地址都算。现存引用记在
  `.baseline/host-plugin-id-references.txt`，只允许减少；接入插件改走 manifest、contribution 与装配来源授信。
- `smoke:plugin:<id>:artifact`
  — 本地 artifact 冒烟，必须包含 package、一次性 bundled root 准备、
  `verify-plugin-artifact.mjs <id> --extra-resources --require-renderer-assets`
  和真实磁盘 backend entry 加载。正式 artifact 在隔离 profile 中走首次安装、启停、保留式卸载、阻止自动装回及随包重装，核对 active 指针和迁移账本。源构建平台作业统一通过 `smoke:plugins:official:artifact` 执行。
- `smoke:plugins:official:r2` — 公网安装冒烟，默认跳过外网，显式设置
  `LINNYA_R2_SMOKE=1` 后按 release target 清单覆盖所有官方插件。

日常 inline/source 启动与 artifact smoke 的来源必须分离：开发启动不扫描仓库
`extraResources/plugins`；单插件 smoke 每次创建只含目标插件的临时 bundled root，
并把该显式 root 同时交给 verifier 和真实磁盘 backend loader。测试应保留“开发态候选为空、
显式 root 可发现、打包态可发现随包目录”三条来源合同，并验证默认随包根与 official release
targets 精确一致，避免非目标插件因本机陈旧目录重新进入默认运行面。

版本内容唯一性必须覆盖三个边界：R2 上传拒绝覆盖同版本不同 sha512，预置 seed
拒绝接受同一版本但 `SHA512SUMS` 不同的既有版本目录，远程安装也只能在下载校验后复用身份一致的 staged 目录。seed 冲突对该插件是硬失败：不覆盖版本目录、不改 active 指针（随包暂存激活同样先核对内容身份），结果标 `conflict` 并单独告警；它只跳过冲突插件，不能中断其余随包插件的准备，必需插件冲突仍阻断启动。安装冲突必须保留原目录与 active 指针。

重型 backend 还必须在自身 build 内提供确定性制品门禁：entry 与 backend 总 raw
budget、metafile 依赖类别、初始 contribution 加载、首次延迟 runtime 调用、以及派生资源的精确闭包都要验证。只检查最终 zip 大小会被压缩率掩盖；只检查动态 import 则可能把依赖挪到另一个文件却没有缩小 artifact。标准库、语言数据等闭包应从制品内容重新推导并与 manifest/checksum/zip/extraResources 对账，禁止用“至少 N 个文件”代替完整性。

现有官方插件统一使用
`guard:agent-boundary`、`guard:plugin-runtime-dist`、`smoke:plugins:official:artifact`，并保留
`smoke:plugin:<id>:artifact` 作为单插件 artifact 定位入口。包边界守卫按 Git 工作区文件清单检查源码和插件配置，覆盖已跟踪文件和未忽略的新文件。
仓库根 `_dev_data/` 与被 Git 忽略的其他本地运行、实验资料不进入该扫描。公共源码和测试不得依赖这些开发资料。

## 守卫要随迁移进度收紧

- 每删一个过渡入口（legacy
  bridge、旧 re-export、旧目录），立刻把对应守卫从「允许过渡」升级为「禁止复活」（路径不得存在 / 任何 import 一律违规）。
- 通用守卫入口：`pnpm run guard:agent-boundary`（全局 Agent 与插件包边界）、`pnpm run guard:plugin-runtime-dist`（运行时产物）。
- 新增公开入口/门面必须同步
  `scripts/guards/agent-package-boundary-guard.rules.ts`。

## 防回潮检查点（来自审计的教训）

写测试/守卫时优先覆盖这些历史踩坑模式：

1. **同名双实现**：同一个导出名出现在两个文件（守卫可按符号名扫描重复定义）。
2. **裸 spread ToolContext / workspaceService 兜底**：host 工具 `{ ...context`
   与 `context.workspaceService ?? new WorkspaceService(...)` 模式由
   `PLUGIN-GUARD-03/04` 拦截；workspace/resource 工具必须走
   `ensureWorkspaceServiceToolContext()`。
3. **host import 插件**：通用 host 生产代码编译期 import `@plugin/<id>/*`。
4. **模块单例存运行态**：插件 enabled 相关的模块级可变量。
5. **清单漂移**：工具名三处清单、版本四处拷贝、IPC 声明↔实际注册、agent
   `requiredSkills` ↔ 随包 skill 资源——一律加契约测试。官方插件禁止再用旧
   `ipcChannels` / `ipcRegistrars` 双字段，`PLUGIN-GUARD-05` 会拦截。
6. **Host 旧白名单**：workspace/read/create/reference/pageContext 里出现
   `document/slides/sheet` 这类封闭插件文档集合时，优先写 fake
   plugin 回归测试证明新增 docType 无需改 Host。
7. **插件 ID 特判**：商店图标、默认名称、AI
   fence、workspace 引用、工具卡显示不能出现 `pluginId === 'slides'/'canvas'`
   的业务特判。已有图标 fallback 走 manifest/meta，文档 UI 走 document type
   registry。

## 历史回归与平台测试

- 启停收缩有现成样例：`enabled-runtime` 相关测试（工具 schema 收缩）、builtin
  manifest 一致性测试。
- 升级/回滚/卸载语义测试参考各插件 `db-ownership` / 升级回滚测试；`ownedTables`
  声明缺表必须 fail-fast，不能在备份层静默跳过。
- 生命周期 active 指针测试参考
  `activatePluginVersionWithMigrations.test.ts`、`reconcilePluginActiveVersions.test.ts`、`diskPluginLoader.test.ts`。重点不是“能安装一次”，而是崩溃/写失败/加载失败后还能恢复到单一事实。
- 平台级缺口（in-flight run 启停、安装并发互斥等）进入
  [README · 已知限制与 Backlog](../README.md#已知限制与-backlog)
  或对应领域设计文档，修复时同步补平台测试。
