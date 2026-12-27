# Linnya 构建与测试指南

本文面向公开仓贡献者，说明从全新 clone 到本地开发、定向验证和非发布构建的稳定入口。发布签名、公证、上传凭据与受保护环境由维护者流水线拥有，不是普通开发前置条件。

返回[开发指南总览](./README.md)。本地环境变量见 [`.env.local` 开发配置](./env-local.md)；平台切换与原生依赖问题分别见[跨平台开发](./cross-platform.md)和[原生模块 ABI 与测试](./native-modules.md)。

## 1. 前置环境

- Node.js 24；精确版本见根目录 `.nvmrc`，支持范围见 `package.json#engines`。
- Corepack 与仓库锁定的 pnpm 版本。
- Rust 工具链和 `wasm-pack`，用于构建 `packages/parser-wasm`。
- macOS 或 Windows。涉及签名、安装器和平台原生能力的最终验收必须在对应真实平台完成。

```bash
corepack enable
cargo install wasm-pack
```

## 2. 安装与启动

```bash
git clone https://github.com/linnlabs/linnya.git
cd linnya
pnpm install --frozen-lockfile
pnpm run dev:electron
```

`pnpm-lock.yaml` 是根工作区唯一依赖锁文件。不要在根目录或 workspace package 中运行 `npm install`，也不要提交 `node_modules`、WASM 生成目录、构建产物或本地凭据文件。

Windows CI 在安装依赖前设置 `npm_config_package_import_method=copy`。这保留 pnpm store 缓存，同时让工作目录中的依赖拥有独立文件身份。Canvas 类型检查和 Vite 制品测试读取真实路径时，可以保留包内的文件名和扩展名。该设置也适用于同一作业中的隔离制品安装。

合并或拉取改了依赖的提交后要在该工作目录重新 `pnpm install --frozen-lockfile`。`pnpm-workspace.yaml` 设了
`verifyDepsBeforeRun: error`：依赖与 lockfile 不一致时，`pnpm run` / `pnpm exec` 直接以
`ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` 失败。加 `-s` 时 pnpm 会连这条提示一起吞掉，只剩退出码 1，
因此 `pnpm -s …` 无输出失败时先运行一次 `pnpm install --frozen-lockfile`。

安全依赖升级需要覆盖根应用、插件和独立 E2E fixture 的实际消费者，以及仍引用旧版本的
间接依赖；检查 lock diff，避免同时刷新无关 peer 依赖。原生图像依赖升级后，除冻结安装、
类型和业务测试外，还需执行 Slides 的 `smoke:raster-worker`，验证真实 Electron 像素链路。
同步使用 `release:lock:production:update` 更新发行专用 `production-package-lock.json`，
通过 `release:lock:production:audit`（冻结一致性和生产依赖安全审计）与 `release:lock:production:install-smoke` 验证；
重新生成第三方 NOTICE，并核对原生包的许可证补充证据版本。源码 lock 更新不代表发行锁、
独立 fixture 或 NOTICE 已自动同步，macOS 冒烟也不能代替 Windows 真机验收。

如果安全修复使用了 pnpm 的 transitive override，且该依赖会进入 Desktop 发行树，必须同时维护
根 `package.json` 的 npm `overrides` 并重新生成发行锁；pnpm 工作区锁和 npm 发行锁是两个独立的
解析边界。升级原生模块后还要执行一次真实安装脚本和最小加载冒烟，确认 override 没有只修复审计
结果却破坏 ABI 或运行时加载。

URL tarball（如 SheetJS）也必须保留 `resolution.integrity`。更新锁文件后核对下载内容的
SHA-512 与发行锁一致，再生成 Source BOM；不能因为来源不是 npm registry 而放过缺失 hash。

判断依赖提示的影响范围时，区分产品构建和独立开发工具。

- ESLint 只用于开发和 CI。升级主版本前，同时核对 [根配置](../../eslint.config.js)使用的 `@eslint/js`、TypeScript 和 Vue 插件及解析器支持的版本范围，再验证自定义规则和代码检查基线。

SRT 0.0.81 的配置 schema 已显式使用 `zod/v3`，可复用 Zod 4 包内的官方兼容入口。
当前两个安装边界均仅对 SRT 的依赖范围覆盖为 4.6.7；这不把其 schema 强行改成 v4 API。
上游放宽依赖范围后可移除此定向覆盖。升级 SRT 必须回归 macOS pipe/PTY 的真实文件权限与进程回收。

Windows 受限 Shell 的完整 CLI 回归使用 `test:shell-tool:windows-current-host-cli-corpus`。除 SSH host/user/key 外，须指定 `LINNYA_WINDOWS_INTERACTIVE_USER`：专用 VM 中已经登录桌面的普通测试用户。SSH 只编排交互式任务；实际打包 Electron、PowerShell、插件 CLI 与审批链路通过普通用户桌面运行，不申请管理员隔离初始化。不能把 SSH 的 Session 0 当作桌面登录环境；结束后回收本次任务与文件。

Windows 整机卸载复用 NSIS 升级卸载的暂存与恢复：普通卸载必须移除安装目录，才移除 HKCU 登记和快捷方式；程序文件被占用时保留卸载入口并允许重试。默认卸载不触碰用户数据。系统通知的激活项（`configureWindowsAppIdentity.ts` 里的固定 CLSID）由应用运行时登记在 HKCU，普通卸载移除，升级保留。运行 `pnpm run test:shell-tool:windows-nsis-current-user-lifecycle` 验证真实 NSIS 覆盖安装、NTFS 独占锁和解锁后重试；不要以 NSIS 外层启动器的退出码代替回读安装目录、登记和快捷方式。完整 Desktop 候选包另行验收。

对话命令权限使用 `pnpm run test:conversation-command-permissions:electron` 验证 Desktop 入口、SQLite 回读、
完全访问确认以及全局收紧。每次启动隔离的 Electron profile 和 Workspace，并记录截图证据。

macOS 的 `test:shell-tool:production-command-approval-dom` 使用真实 Renderer/Preload，覆盖可见凭据路径的三档权限、本次批准与保存规则。
窗口默认隐藏（`LINNYA_PROBE_WINDOW=hidden`），可用 `LINNYA_PROBE_WINDOW=visible` 显示窗口，或用 `LINNYA_PROBE_WINDOW=inactive` 显示但不激活窗口。
两类 E2E 都会重建 command runner，须顺序运行，不能共享 `dist/main/commands` 并发构建。

Shell 生产场景的[夹具打包参数](../../scripts/e2e/shell-tool/harness/shellFixtureExternals.mjs)复用
[Desktop Main 的外部依赖清单](../../scripts/build/definitions/desktopEsbuildTargets.mjs)。同一入口包含 Agent 和命令链路时，额外保留 `node-pty`。
原生包由目标环境加载。macOS 开发夹具链接当前工作目录的依赖，Windows 打包夹具从各自的安装清单准备运行依赖。
调整清单后，在 macOS 顺序运行 `test:shell-tool:production-agent-command`、`production-agent-process`、`production-agent-pty`、`production-active-conversation-deletion` 和 `production-child-agent`（后四项沿用同一脚本前缀），验证打包及 Electron 执行结果。

产品及官方插件使用正式 npm Linnkit 0.53.0 与 Zod 4.6.7。
产品自带[轻量估算](../../src/app-hosts/linnya/adapters/runtime-assembly/README.md#可观察性装配)，根清单用依赖覆盖去掉了 Linnkit 的 `tiktoken`。
需要按 encoding 精确计数时，先恢复这项依赖。
Zod 主版本升级必须同时检查
模型列表的缺省字段、工具错误路径、图表诊断与递归 JSON 输入类型，并重建 schemas 的 CJS/ESM
产物和生产锁。不能只通过依赖覆盖声明兼容；运行合同与独立打包消费门禁都必须通过。

开发入口按依赖图并行准备 runtime、WASM、资源和 workspace package。每个长期 watcher 只执行一次首次构建；
收到本轮成功事件、完成资源复制和 Backend/原生依赖门禁后才启动 Electron。Vite 在自己的依赖就绪后提前启动并预热入口。workspace package 的额外预热依赖由各自 manifest 声明，
从声明者的 `node_modules` 解析；不要把裸包名加到根 include 或在根补装包来掩盖 pnpm owner 边界。
开发会话退出或首次构建失败时，统一关闭本次创建的进程和 Vite。只验证准备阶段、不打开应用可运行
`pnpm run dev:electron --build-only`；多 worktree 可同时运行相同命令，隔离规则见[开发配置](./env-local.md)。具体职责见 [build-session](../../scripts/development/features/build-session/README.md)。

Qdrant 与 Headless Node 按各自锁定目录准备。已安装 Node 的 manifest、目标平台、归档身份与可执行文件 hash
通过正式 runtime resolver 校验后直接复用；宿主目标还验证实际 Node 版本。损坏或版本变化才重新准备，不能仅凭文件存在跳过校验。
这些准备只发生在源码开发或打包阶段；Desktop 安装包通过 `extraResources` 携带已经校验的独立 runtime，最终用户启动应用时不再下载。

Linnya 是桌面产品，安装包体积、磁盘缓存和运行内存都是用户能感知的成本。需要新的依赖、模型或下载时，按“已有依赖 → 系统自带能力（如 macOS Vision）→ 云端 → 本地模型”的顺序选，并给出每个方案的体积、内存和平台覆盖；默认不往安装包里加推理运行时和模型，按需下载要先说明大小。是否引入由用户决定。

runtime 下载与生产依赖安全审计访问网络时，只对可识别的临时传输错误（连接被拒或被重置、超时、DNS 暂时失败）
重试两次，间隔 5 秒、15 秒；HTTP 错误、证书错误、归档校验不符和审计查出的漏洞都当场失败。重试用尽后日志里写一行
`[network-failure]`，本地 CI 的失败摘要据此把这一步标为网络原因。判定在
[`transientNetworkFailure.cjs`](../../scripts/build/functions/transientNetworkFailure.cjs)，重试在
[`retryTransientNetwork.cjs`](../../scripts/build/orchestration/retryTransientNetwork.cjs)。

App Server ready 仍要求本地数据库、目录恢复和正式路由可用；账号的远端模型目录刷新在此后由 Backend owner
后台执行，完成后通知 Renderer 重读目录。上游网络慢不会阻塞开窗。设置页面按实际进入的 Tab 加载；Vite 不监听运行数据与隐藏窗口生成物，避免写日志或 worker 构建触发主页面重载。

生成的 Qdrant 文件不进入源码版本控制。PDF 文本提取和转图统一使用 `pnpm-lock.yaml` 锁定的 `pdfjs-dist` 与 `@napi-rs/canvas`，不从 Homebrew、系统 `PATH` 或相邻仓库寻找实现，也没有额外 runtime 下载步骤。PDF 的多页内存与事件循环验证见 [`src/features/parsers/pdfParser/README.md`](../../src/features/parsers/pdfParser/README.md)。

启动失败时先修复最早失败的 owner gate；不要通过删除用户数据、增加 fallback 或绕过合同校验掩盖构建问题。

Renderer 业务代码由 Rollup 按依赖图和动态 import 分块；不要按 Editor、Conversation 等目录强制切割互相引用的模块。
标准正文的 `@linnya/markdown-document-core` 在各消费者构建时内联，生产安装清单按既有bundled workspace规则移除开发软链；它不需要安装包在源码仓外解析 `workspace:*`。
这种切割曾使正式包在常量初始化前访问它而白屏，开发服务器并不能复现。构建将 `CIRCULAR_CHUNK`
视为错误；第三方 vendor 缓存块和独立的图表动态入口仍保留。修改分块必须验证编译后的成品首次开窗，不能只看 Vite 构建退出码。Renderer 入口静态体积与禁止进入首屏的重型依赖（如 `konva`、`vue-konva`、`katex`、`@tiptap/*`、`prosemirror-*`、`markdown-it`、`highlight.js`）由 `pnpm run guard:renderer-entry-budget` 通过 `bundle-trace` 守住。

## 3. 按改动范围验证

先运行最小而真实的 owner gate，再按影响范围扩大。常用入口：

| 改动范围 | 验证入口 |
| --- | --- |
| Renderer TypeScript 与模块解析 | `pnpm run typecheck:renderer`、`pnpm run guard:renderer-module-resolution` |
| Linnya CLI TypeScript | `pnpm run typecheck:linnya-cli` |
| 无 Electron CLI Runtime | `pnpm run test:linnya-runtime:e2e` |
| 单个测试或业务链路 | `pnpm exec vitest run <test-file> [<test-file>...]` |
| Renderer UI package | `pnpm --dir packages/renderer-ui run gate` |
| Schemas package | `pnpm run test:schemas-package-gate` |
| Provider catalog | `pnpm run test:provider-catalog-package-gate` |
| Slides plugin | `pnpm --filter @plugin/slides typecheck` 与 `pnpm --filter @plugin/slides test` |
| Base plugin | `pnpm --filter @plugin/base typecheck` 与 `pnpm --filter @plugin/base test` |
| 全仓、Renderer 与插件集成测试的 TypeScript 基线 | `pnpm run guard:tsc-baseline` |
| 代码边界与格式 | `pnpm run lint:code`、`pnpm run lint:style`、`git diff --check` |

凭据持久化变更需覆盖 App Server 的 `credentialPersistence.integration.test.ts` 与
Backend Worker 的 `workerModelCredentials.integration.test.ts`：前者验证模型、OAuth、插件的
保存/重启、损坏保护、并发进程和写入中断，后者验证独立线程的模型 Key、OAuth 与环境变量。
Web Search/Read 的配置持久化测试覆盖各自 namespace 与脱敏视图。执行 Main、Backend、Worker
构建后，继续跑 Shell 的真实 macOS 审批 DOM 和 Windows 普通用户 CLI corpus，验证实际
`credentials.json` 在三档权限下的访问结果。记录实际测试的 Windows 版本和架构；兼容目标不能表述为已完成实机验证。

Sandbox 的跨平台打包验收入口是 `test:shell-tool:formal-electron-sandbox`（macOS）和
`test:shell-tool:windows-formal-electron-sandbox`（macOS 经 SSH 控制 Windows）。两者共用
`scripts/e2e/shell-tool/harness/buildFormalSandboxFixture.mjs`，将 Slides profile 打成独立 CJS
制品，并用插件正式构建入口携带最小 TypeScript runtime，避免源码内联或本机依赖掩盖安装态缺失。
这组 fixture 验证 Sandbox 运行合同，不代替完整 Desktop 安装包验收。

定向运行时直接把测试文件或目录交给 Vitest，也可以使用 `pnpm test <test-file>`。不要在
`pnpm test` 后添加 `--`：pnpm 会把它原样传给 `vitest run`，后面的路径不再成为文件过滤条件，
从而运行整个测试发现范围。需要预览命中文件时使用 `pnpm exec vitest list <test-file> --filesOnly`，
该命令只列出文件，不执行测试。

`pnpm run test:renderer` 同时运行两个互斥 project：`renderer` 只消费生产 Renderer catalog；
`renderer-host-integration` 复用根配置，覆盖真实 Markdown schema、normalization 与插件 manifest
对照。跨层文件在 `scripts/test-runner/definitions/rendererTestScope.ts` 显式登记，不放宽生产 alias。
CI 的 `guard:renderer-module-resolution` 检查直接导入 Host `src/` alias 的 Renderer 测试是否已登记。
可用 `--project renderer` 或 `--project renderer-host-integration` 定向验证；两类都属于正式 Renderer gate。

根 Vitest 配置只从 `src/`、`apps/`、`packages/` 和 `scripts/` 发现测试，并排除依赖、
构建输出、运行数据和临时目录；`_dev_data/` 中的冻结源码与 benchmark 产物不属于当前测试集。
Vitest 不自动沿用 `.gitignore`，新增源码根或生成目录时必须同时检查发现边界。正式源码内的
`fixtures/`、`testkit/` 等测试支持目录仍可被发现，不能通过统一排除夹具目录来消除失败。
排除规则应指向生成物 owner；`storage`、`logs`、`temp` 也可以是合法业务目录名，不能全局排除。
开发运行时的这些目录由 `_dev_data/` 边界覆盖，仓库根的历史临时构建目录则在源码发现范围之外。

公共源码净化门禁使用 `pnpm run guard:public-source-sanitization`。它扫描 Git 已跟踪和未忽略的候选文本文件，拒绝开发者用户目录、机器卷、盘符根开发 checkout、父级个人工作区路径、macOS 用户临时目录、绝对符号链接和已退役产品身份；文档与测试只能使用 `name`、`example`、`${变量}` 或 `<用户名>` 一类明确占位符，门禁本身不得记录真实用户名、本机路径或旧名称字面量。

Markdown 链接门禁使用 `pnpm run guard:markdown-links`。它按 Git 已跟踪和未忽略的文件清单检查全部 Markdown 的仓库内链接：不能越出仓库根，目标必须在仓库里，标题锚点必须存在。按文件清单而不是磁盘判断，是因为多写一级 `../` 会在开发机上落到仓库外的父目录，公开仓库里却是坏链接。写法规则见[文档规范](./documentation.md#4-链接路径与示例)。

**代码检查基线。** `pnpm run lint:code` 在公共 CI 执行。规则只有 error 和 off 两档，只管正确性与边界，不检查排版（Canvas 的排版由它自己的 guard 用 Prettier 检查）。接入 CI 前已有的问题按文件和规则计数记在根目录 `eslint-suppressions.json`（ESLint 自带的批量压制），同一文件再出现同类问题就会失败；修掉旧问题后 lint 会提示基线过宽，运行 `pnpm run lint:code:prune` 收紧。基线里的路径相对于仓库根目录，所以插件自己的 `lint` 脚本也从根目录运行（`pnpm -w exec eslint … packages/plugins/<id>/src`），与根检查共用同一份基线。不要用 `--suppress-all` 把新问题写进基线，也不要为过门禁加 `eslint-disable`；确需例外时写成 `eslint-disable-next-line <规则> -- <原因>`。反复纠正 Agent 的同一种错误时，优先在 `eslint.config.js` 加一条带说明的规则，而不是在文档里多写一句提醒。

**类型检查基线。** 公共 CI 的 `pnpm run guard:tsc-baseline` 按项目独立统计错误。每份基线只允许下降，项目间不能抵消。错误减少后运行 `pnpm run guard:tsc-baseline:update` 收紧并暂存对应文件。新增错误必须修复，更新命令也会拒绝上调。

| 检查范围 | 配置 | 基线 |
| --- | --- | --- |
| Host、契约包、Shell E2E 与跨层测试等，Shell E2E 的 fixtures 和 harness 单独要求零错误 | 根 `tsconfig.json`，使用 tsc | `.baseline/typescript-errors.txt` |
| Renderer 生产代码 | `apps/renderer/tsconfig.json`，使用 vue-tsc | `.baseline/renderer-typescript-errors.txt` |
| 插件与 Host 集成测试、夹具及其导入的源码 | `packages/plugins/tsconfig.json`，使用 vue-tsc 检查真实组件参数 | `.baseline/plugin-tests-typescript-errors.txt` |

合入带新插件测试的分支时，目录内的 TypeScript 文件会自动纳入检查。沿用根项目与 Vitest 的入口别名，先合并夹具和调用合同，再运行上述门禁。插件集成项目与 Renderer 都已清零，无须登记新文件或手动调整基线。

Renderer 路径别名由 `scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog.ts` 唯一维护，变更后运行 `pnpm run generate:renderer-module-resolution` 并由 `pnpm run guard:renderer-module-resolution` 校验（规则见 [Renderer domains 工程配置](../../apps/renderer/domains/README.md#工程配置速记vite--tsconfig常见疑问)）。这个债务门禁不能代替改动 owner 的严格 typecheck，新代码不得以“总数没有增加”为理由引入新的类型问题。

依赖升级后若大量错误集中在命名空间类型、公开导出或推断链上，应先验证实际 npm 包的声明产物，
不能直接调高或重建基线把依赖回归记成存量债。Linnkit 只使用已发布的精确版本；声明问题在独立
Linnkit 仓修复并通过不含源码 alias 的产物类型门禁后发布，Linnya 再升级、复测并收紧原有基线。
禁止修改 `node_modules`、回连相邻源码或扩大类型断言来绕过这条验收链。

测试应覆盖真实业务流程、合同和失败语义。不要用 README snapshot、CSS 数值快照或无业务意义的覆盖率测试代替行为验收。
`test:workspace-plugins`按包依次运行，包内仍由各自Vitest并行；避免多个测试池同时按整台机器分配worker，令共享CI上的真实历史/日志裁剪业务用例因CPU争用超时。原生性能门槛仍由独立固定硬件验收。

### 全量并发故障的对照

排查默认并发失败时，在同一源码、Node 和依赖环境中顺序对照 `pnpm exec vitest run` 与
`pnpm exec vitest run --maxWorkers=4`，分别保留每轮耗时、失败断言与资源采样；两轮测试不能互相争用资源。
限定 worker 是诊断手段，不是通过全量门禁的替代办法。

组合行为测试的静态依赖应在模块收集阶段加载，通过 owner 的正式 reset 和环境变量恢复隔离每例。
不要把 Vite 首次转换整个依赖图的时间算成某个同步行为的响应预算；专门的冷启动/import 边界测试仍应保留原目标。
不能用加大 timeout、删除断言或跳过测试掩盖资源争用。

真实子进程夹具应等待 `close` 收齐 stdout/stderr，并保留退出信号、耗时和失败时的业务事实。
从 worker 请求 SIGKILL 后应停止执行并等待 OS 终止，不能紧接着抛占位异常：信号送达前异常可能已被业务层持久化。
恢复测试需要先确认 Runtime tool output，再与 UI projection 对照，避免把工具失败误判为投影失败。
脚本化 CLI bridge 使用共享协议常量、严格 handshake schema 和匹配当前 checkout 的实例身份，不能手抄旧版 wire shape。

## 4. 构建

App Server 单次构建只拆分业务后端。esbuild 先按 ESM 拆分，再[逐文件转成 CommonJS](../../scripts/build/orchestration/backendCommonJsPlugin.ts)，让独立 Node 按需加载。每次只清理输出目录中旧的 `app-server-chunk-*.cjs`。复制、解包和检查时，`app-server-backend.cjs` 与同目录的全部分块必须来自同一次构建。启动入口、字体扫描和 CLI 各自保持单文件。监听构建保留单文件后端，也不删除旧分块，避免运行中的进程首次加载时找不到文件。App Server 与命令执行器共用 [CommonJS 模块地址转换](../../scripts/build/functions/defineCommonJsModuleUrl.ts)，保证沙箱运行时在两种构建下都能解析当前模块的路径。

[启动边界门禁](../../scripts/guards/app-server-backend-boundary-guard.mjs)在子进程中加载后端入口。它按实际加载的文件核对构建时记录的 SDK 来源。工厂清单中的包名不能证明 SDK 已加载。同步能力查询的范围见 [App Server 运行时](../../src/app-hosts/linnya/app-server-runtime/README.md)。

桌面主进程通过 `import()` 加载，单个非 ASCII 字符也会让 V8 用双字节保存整份源码。单次构建时，主进程与界面共用[正则字面量转义](../../scripts/build/functions/escapeNonAsciiRegExpLiterals.ts)，转义全部非 ASCII 字符，保留字面量的匹配语义。监听或带源码映射时跳过。

App Server 业务入口和分块由 `require` 加载，Latin-1 仍可单字节保存，只需转义超过 U+00FF 的字符。单次构建对 App Server 业务入口和每个分块使用[后端源码转义](../../scripts/build/orchestration/backendSourcePlugin.ts)。它们已压缩空白，只转义正则。Base、Canvas 和 Slides 仍只处理各自的后端入口。在默认 ASCII 输出上保留行结构，额外转义普通前导注释里的宽字符、去掉前导 JSDoc 的说明文字。保留许可注释、模块路径和换行，便于用错误堆栈定位。正则转义使用全局构造器，入口及其依赖需保持 globalThis 可见且 RegExp 未被替换。监听构建、带源码映射的构建和同批生成的 CLI、Worker、Preload 不使用这一步。

主界面、插件界面和 Canvas、Slides 的隐藏渲染页使用[界面脚本转义](../../scripts/build/orchestration/rendererSourcePlugin.ts)，原因相同：界面文案会让 V8 用双字节保存整个脚本。它在分块定稿后输出 ASCII，正则就地转义并保留字面量，因为界面会逐字反复执行正则。带标签模板的原文不能改写，不要把大段中文放进这类模板。新增界面构建入口时要加上这一步。监听构建和带源码映射的构建不使用。

### 公共 CI 的执行与缓存

全量公共测试使用 Vitest 原生两路分片（每次推送的 macOS 任务合计不超过账号的 5 台并发上限），保留完整发现范围、文件隔离和既有断言；
全量测试的汇总门要求所有分片成功。各分片分别显示依赖准备、WASM、
Main、Backend 和测试耗时。Backend 入口负责准备 schemas，不在同一任务中提前重复构建。
平台源码构建继续覆盖 macOS 与 Windows，独立 package、架构和供应链门禁保持原有范围。
macOS 平台任务复用本轮构建的 Backend 和 CLI，在准备锁定版本的 Node、Qdrant 并构建 Worker 后运行真实 Runtime E2E。

开发分支运行 `pnpm run ci:quick` 获取本地反馈。PR 共用变更范围判断，并保留完整公共架构检查。PR 的 `Public test suite` 汇总门要求本次选中的每个任务都成功。触发范围、Canvas 平台回归和新增插件的接入方式见[插件增量 CI](../../scripts/development/features/plugin-ci/README.md)。

公共 [Rust 准备入口](../../.github/actions/setup-rust-build/action.yml) 固定 Rust 与 wasm-pack，
从 `Cargo.lock` 读取 wasm-bindgen 版本，下载校验过的预编译工具；下载失败不退回现场编译。
Cargo 只缓存这三个原生 workspace 的依赖，不缓存安装包、签名结果、用户数据或私有配置。
pnpm 缓存仍由 `setup-node` 管理，缺少任意缓存时均从正式锁文件重新准备。

Canvas 的 Ubuntu 绘制任务从当轮 APT 索引读取 `fonts-noto-cjk` 的版本与 SHA-256，只缓存对应的 `.deb`。命中后仍核对摘要并通过 APT 安装，Xvfb、Electron 系统依赖及绘制验收照常执行。

对话界面回归（Conversation Regression）只在 macOS 运行：用 Desktop 探针启动隔离的真实 Desktop，外部模型换成本机回环脚本，跑[业务验收入口](./acceptance-scenarios.md)里两篇对话同时运行的场景，全程 Renderer 不得出现异常。探针按源码新旧自动补构建，证据目录随任务上传。`ci:local` 将对话实跑安排在负载敏感阶段。

连续推送只取消同一 PR 的旧运行。main 使用独立运行分组，保证每次提交都保留完整检查。
不对 Markdown 做整体路径排除：Skill、提示词、发行说明和部分测试输入也是 Markdown。
修改 CI 后，应比较同一产品源码的实际 job 与 step 时间，并区分冷缓存和热缓存。

```bash
pnpm run build:wasm
pnpm run build:frontend
pnpm run build:main
```

源码开发可用 `pnpm run build:linnya-runtime` 同时构建 Backend、固定 runtime 辅助产物和 CLI bundle，再用 `pnpm linnya:runtime --workspace <绝对路径>` 启动前台 Host。这个入口不启动 Electron，也不代表安装器已经把 CLI 发布到系统 `PATH`。完整使用与能力限制见 [`apps/linnya-cli/README.md`](../../apps/linnya-cli/README.md)。

macOS 签名时，V8 的只读编译缓存数据由外层 App 的资源签名封存。打包钩子逐文件核对缓存摘要；若把缓存当作独立可执行文件再签名，会修改缓存字节或遇到只读权限错误。

正式 Desktop 安装器还涉及原生资源、签名、公证、SBOM、NOTICE 和三平台验收。普通贡献者不需要发布凭据；本地构建通过不等于产物可以发布。

源码运行、社区安装包和官方发行是三个不同身份。普通 `build:electron*` 或 ad-hoc
签名产物没有 Linnya 发行清单，运行时按 `community` 处理，不连接官方更新和 Cloud。
`official` 必须由受保护环境生成发行 payload、使用受信 Ed25519 私钥签名并与平台代码
签名策略共同进入发布证据（Windows 可显式选择[正式未签名模式](../../src/infra/adapters/local-process-runtime/windows/README.md#7-打包和发布风险)）；普通环境变量、`NODE_ENV=production` 和 `app.isPackaged` 都不能
提升发行身份。生产打包显式使用 `--publish never`，上传由独立发布步骤负责。公开 key ring 位于 `src/electron-main/distribution/registry/`，只含公钥。

## 5. 原生模块与跨平台边界

`better-sqlite3`、Electron、图像与音频原生模块必须匹配当前 Node、Electron、平台和架构。切换 Node 或 Electron 版本后，先重新执行冻结安装，再运行仓库提供的 runtime 验证；不要复制另一台机器的 `node_modules`。

App Server 与后台 Worker 使用独立 Node，只能读取物理文件，不能解析 `app.asar`，所以生产
`node_modules` 整棵解包。

生产 `node_modules` 只装运行时真正要从包目录加载的依赖（原生模块、按包目录找资源的包及其
传递依赖）。Main、App Server、Worker 和 Renderer 的其余 npm 依赖已经打进各自的 bundle，不再
重复安装。名单在
[`productionRuntimeDependencies.mjs`](../../scripts/build/definitions/productionRuntimeDependencies.mjs)，
生产 lock 由它生成；`guard:production-runtime-dependencies` 在 `dist_build` 装完依赖后用 esbuild
读出成品脚本实际引用的外部包并与名单比对，成品要用却没登记、登记了却没人用都会让打包失败。
新增不能内联的依赖时，同时改 bundler 的 external、这份名单，并运行
`pnpm run release:lock:production:update`。门禁看不到运行时拼出来的加载（`createRequire`
的返回值等），这类依赖要登记到名单的动态部分并写明加载方。
打包时 `dist/` 只收 Desktop 自己的构建产物（`main`、`renderer` 与 Host 任务 Worker），清单在
[`desktopDistOutputs.mjs`](../../scripts/build/definitions/desktopDistOutputs.mjs)，任务 Worker 的构建入口也从这里读。
`dist/` 里的其他东西（发布用的 `runtime-components`、本机插件目录验收留下的 `dev-plugin-catalog` 及其开发签名私钥、
旧构建残留）留在原地并在打包日志里列出，不进安装包；清单里的产物缺失时打包直接失败。
已内联依赖的许可证声明由随包的 `THIRD_PARTY_NOTICES.txt` 覆盖；安全审计
（`release:lock:production:audit`）同时审计生产 lock 和 pnpm 的生产依赖图。
录音长于三分钟时，App Server 的音频 Worker 会加载 `@discordjs/opus` 解码并切分。构建按 N-API v3、目标系统和架构选择二进制，按 `config/headless-node-runtime.json` 指定的 Node ABI 放入 `prebuild/`；开发安装和发行包裁剪使用同一目录规则。
生产打包在 `npm ci` 与原生二进制收窄之后运行 [`prunePackagedNodeModules.cjs`](../../scripts/build/functions/prunePackagedNodeModules.cjs)，移除保留依赖内部的 C/C++ 编译源码、未使用编码表与浏览器重复构建，同时逐包校验运行时入口与许可证文件完整；Electron 启用 `compression: maximum` 且仅保留中（简/繁）、英系统语言包，macOS DMG 统一采用 `ULMO`（LZMA，兼容 `minimumSystemVersion: 13.0` 与公证校验，自动更新仍走独立 `.zip`）。
安装验收必须把完整 App 复制到仓库外再启动；仅在 `dist_build` 内运行可能借用祖先目录的
`node_modules`，掩盖安装包漏依赖。平台源码 CI 同时执行官方插件 artifact 编排，验证
Windows 的批处理入口和 Mac 的直接进程入口均可完成构建与打包。
此入口自行先编译插件依赖的公共 schemas；平台 CI 在其他构建之前运行它，保证干净 checkout
不依赖本机残留的 `packages/schemas/dist`。

平台相关改动至少要区分：

- 可在普通 CI 验证的类型、合同和纯函数；
- 必须在真实 Electron 中验证的 ABI、进程与 IPC；
- 必须在目标操作系统验证的签名、权限、安装器和自动更新。

具体重建流程见[跨平台开发](./cross-platform.md)，ABI 与运行时验证合同见[原生模块 ABI 与测试](./native-modules.md)。

Shell 的 packaged Agent E2E 在独立进程中同时安装 scripted 推理目录与 Host 模型目录，
让持久化 Run 准入读取真实模型事实；夹具账号投影只驻留内存，不访问用户凭据。
Graph 与 AgentRunner 通过 `createProductionE2eGraphRuntime` 绑定同一执行事务，
先持久化工具执行意图，再提交结果 receipt；不能把非持久化 Graph 与可恢复 Run 混装。
Windows 夹具应与产品同步 SQLite N-API 版本，并随包携带后端需要的 HarfBuzz loader。
Sharp 的公开入口可能是 JavaScript loader；PE 架构校验通过共享
`scripts/e2e/shell-tool/harness/resolveWindowsSharpBinary.mjs` 定位包内原生制品，不能把入口脚本当作 DLL。

## 6. 凭据与网络

开发、测试和公共 CI 不应依赖维护者 token、私有 registry 或相邻私有仓。Provider 凭据只放在 Git 忽略的本地配置或用户运行时配置中；禁止写入 fixture、日志、命令行示例和构建产物。

仓库默认使用官方公开 registry。区域镜像只能是开发者自己的可选配置，不能写成项目成功构建的必要条件。

## 7. 提交前检查

- 修改属于正确的 domain、feature 或 package owner。
- 跨边界只使用 public contract、port、registry、event 或 app-level orchestration。
- 已运行与风险相称的 owner gate 和必要集成测试。
- 没有提交 secret、绝对本机路径、生成物、临时调试输出或私有源码依赖。
- 文档和稳定合同与实现保持一致。
- 推送公共 `main` 前，用 `pnpm run ci:local` 在本机干净检出里跑 CI 的 macOS 步骤，失败不停、一次汇总；Linux/Windows 组合仍由 GitHub 验证。说明见[本地 CI](../../scripts/development/features/local-ci/README.md)。汇总末尾列出耗时贴近超时上限的用例，它们可能在更慢的 GitHub 测试机上超时，见[用例耗时预算](../../scripts/development/features/local-ci/README.md#用例耗时预算)。

## Agent 运行场景

改 Flow、插话、暂停/继续、实时投影或模型请求组装时，用 [Agent 场景测试](../../scripts/development/features/agent-scenario/README.md)（`pnpm -s scenario run`）写和跑场景：只替换模型和工具，其余走生产装配，并检查实时、重载与模型请求一致。涉及时序组合的再跑 `pnpm -s scenario fuzz`。

改 Provider 适配、消息格式或插话送达位置时，再用 `pnpm -s scenario run real-model --real-model` 在当前 checkout 开发实例已配置的模型上核对一次（会调用上游、产生费用；默认 DeepSeek 与 GLM Flash）。

## 前端调试与本机界面验收

按用户行为选测试入口，见[业务验收入口](./acceptance-scenarios.md)。

在 macOS 上用 `pnpm -s test:frontend:e2e --suite quick` 串行重跑常规隐藏窗口场景。日常只读比对，缺图会失败。首次建基线或更新时，由负责改动的开发者（包括 agent）按[基线流程](../../scripts/e2e/README.md#关键画面与基线)核图确认。运行 `pnpm -s test:frontend:e2e --suite full --list` 查看全部脚本、断点和外部条件，去掉 `--list` 执行。两套都能用 `--plugin knowledge` 或 `--case <场景名>` 缩小范围。

macOS [全量本地 CI](../../scripts/development/features/local-ci/README.md#前端快速验收)按干净检出的改动自动运行快速场景。用 `pnpm -s test:frontend:e2e --changed --list` 预览包含未提交改动的选择，去掉 `--list` 运行。逐项耗时、结果与未执行原因见输出目录的 `summary.json`。退出码 2 表示仍有未运行项。完整套件涉及制品重建、大数据量和故障注入，发布前按[前端验收清单](../../scripts/e2e/README.md)准备独立环境单独运行。

优先运行 `pnpm -s probe up` 启动独立的真实 Desktop，随后用 `snapshot` 定位界面、
`shot` 截图、`logs` 查错。拖动类验收使用逐步采样和跟手断言，动效可用曲线或定格拼图取证。
当前探针支持 macOS，使用本 checkout 的构建产物与源码 Vite，不占用日常开发 profile 或数据。
首次构建、更新后端、选择隔离实例和清理现场的步骤见 [Desktop 开发探针](../../scripts/development/features/desktop-probe/README.md)。

## 并行 Desktop 回归

完成 `pnpm run dev:electron --build-only` 后，macOS 可运行 `pnpm run test:development:parallel-desktop`。
该 gate 用当前正式构建产物启动三个临时开发实例（其中两个在同一 checkout 设置独立实例根，第三个在独立临时工作目录物化正式插件来源），通过探针隐藏窗口并隔离启动失败的原生消息框，验证全过程不抢占前台焦点，覆盖 Renderer/API/Qdrant 端口、profile、CLI 描述、
向量数据隔离、同目录单实例和独立退出；不读取开发者数据库或调用模型，结束后清理临时进程与文件。
Windows 的 profile 与动态端口逻辑共用同一实现，仍需 Windows 真机验收；该 gate 不代替平台发布验收。

Slides 的源码 ESLint 由 `pnpm --filter @plugin/slides lint` 执行，并纳入公共 package CI。
Sandbox 生成的 ambient DSL 声明是供独立 deck.js 消费的 API，保留公开类型，不按宿主引用数删除。

### Slides 系统编辑身份回归

身份实现与兼容边界见 [owner 文档](../../packages/plugins/slides/src/backend/sandbox/authoringIdentity/README.md)。修改调用追踪、人工值或源码写回时，至少运行该目录集成测试、manual-edit 保存重开与历史集成测试、Slides 全量测试、类型/lint、codegen-first 检查及 backend artifact smoke；选择交互和提示变动还需原生 preview-transitions。实际验收用 Linnya CLI 的 Workspace write/read/edit 回执记录文稿、修订与诊断，再验证预览和导出。CLI 工具调用不使用 LLM，不能记为模型质量实验。

修改 `slides:view-snapshot` 协议后，还必须完全退出对应 Desktop 开发实例，从该工作目录重新启动并打开真实文稿。Vite 热更新、构建成功与独立 CLI 渲染不证明正在运行的 Backend 已使用新协议；版本不一致必须明确报告并保留原文稿，不能通过放宽 codec 或转换版本号掩盖。

Slides 文字强调或字体解析变化还需运行 `pnpm --filter @plugin/slides smoke:raster-worker`。该门禁用真实系统字体与 HarfBuzz 验证普通、粗体、斜体、粗斜体产生不同像素，显式取消后恢复普通画面，并在安装 PingFang SC 的机器验证 Semibold 字面匹配。整框与选区样式的持久化、重开和 PPTX 标志由 manual-edit 保存重开集成测试覆盖。字体目录缓存规则变化后需重启 Backend，让平台重新扫描；不要把旧运行实例当成新代码验收。
