# 本地 CI（macOS）

`pnpm run ci:local` 在本机按 `.github/workflows` 跑 CI 步骤，推送前一次看全所有失败，不用靠 GitHub 一轮一轮试。

开发分支可用 `pnpm run ci:quick` 选择受影响的插件；改动落在公共代码时回退为下面的[预检](#预检)，`--working-copy` 将 Git 可见的未提交改动带入临时检出。快速入口的运行不会生成合入回执。见[插件增量 CI](../plugin-ci/README.md)。

## 做什么

- **命令来自工作流本身**：直接读取全量工作流的 `run` 步骤，忽略只负责选择任务的 PR 入口，不另维护命令清单。工作流改了，本地跟着变。
- **干净检出**：默认在系统临时目录为当前提交建一个 detached worktree，从装依赖开始跑，跑完删除。和 CI 一样没有本地 `_dev_data`、构建产物和未提交改动；有未提交改动时会提示。`--in-place` 直接用当前目录，快但会受本地残留影响（例如要求输出目录全新的画布探针）。
- **禁用 `tsx` 磁盘缓存**：临时检出每次路径唯一，`tsx` 磁盘缓存无法跨次复用且会持续向系统 `$TMPDIR/tsx-*` 残留条目，拖慢后续所有 `tsx` 启动并占用数百 MiB 驻留内存；`ci:local` 默认设置 `TSX_DISABLE_CACHE=1`（可显式传环境变量覆盖）。
- **Runtime 下载包**：本工作区的 `_dev_data/ci-local/runtime-archives/` 保留 Headless Node 与 Qdrant 的上游归档。准备脚本按当前目录清单的 SHA-256 校验后才使用，缺失或不匹配时重新下载。每轮在自己的检出里重新解包并验证可执行文件。删除该缓存后下次恢复冷启动。
- **失败不停**：CI 里步骤默认 `success()`，前面一失败后面就跳过，后面的问题被遮住。本地继续执行，最后汇总全部失败。显式写了 `if:` 的步骤仍按真实结果求值。
- **相同步骤只跑一次**：命令、环境、目录都相同的步骤（例如每个任务开头的装依赖）复用第一次的结果；另一个任务正在跑同一步时等它结束再复用。
- **Schemas 编译一次**。干净全量运行中，公共包、Canvas、Backend 和官方插件共用首次成功编译的 schemas。每个消费者仍校验公开入口的类型声明并实际加载 CommonJS 和 ESM，公共包门禁仍从 tarball 解包验收。直接调用、定向 CI、`--working-copy` 和 `--in-place` 每次从头构建。
- **Provider Catalog 编译一次**。公共包门禁和 Backend 在同一份干净全量检出中共享 Catalog。公共包门禁每次打包、解包，并通过 ESM 和 CJS 验证两个公开入口。单独运行 Backend 或公共包门禁时会从头构建。
- 公共包任务和 Canvas 回归都通过 Canvas 包自己的 `test` 脚本跑业务用例。本机全量运行的两条记录指向同一次执行，失败也会复用。只选其中一个任务时会实际执行一次。Host 持久化用例另行加载本轮构建的 Worker，绘制、像素和隔离产物仍各有独立结果。
- **Canvas 制品只打包一次**：干净全量运行中，官方插件生命周期和 Canvas 专项隔离验收使用同一份 Canvas 制品。打包与产物门禁成功后记录本轮 SHA-512，两套验收各自创建隔离目录并检查实际 ZIP。单独运行 Canvas 工作流、直接调用专项 smoke 或使用 `--in-place`、`--working-copy` 时仍从头准备。
- **并行但不放松**：任务之间按声明的调度类别并行，任务内部仍按工作流顺序执行；测试分片合并为一次多 worker 运行。见下文“并行与串行”。
- **证据**：失败任务的 `upload-artifact` 路径会从干净检出复制到日志目录。
- **失败摘要**：每个真正执行并失败的步骤，在回执里带一份有长度上限的 `failureDigest`，终端也打印它，代替整段日志末尾。内容是失败用例、断言消息和报错位置（只读 vitest 在全部用例跑完后输出的失败段落，测试自己打印的错误与警告不会混进来）、步骤日志末尾若干行，以及两个诊断信号：`networkFailure`（构建脚本重试用尽后写下的 `[network-failure]` 标记，见[构建与测试](../../../../docs/development/build-and-test.md)）和隔离重跑结果。失败类别直接看步骤的调度类别 `kind`，不另做日志分类。
- **用例耗时预算（只做提示）**：见下文“用例耗时预算”。
- **失败用例隔离重跑（只做诊断）**：合并测试失败、且解析出的失败文件不超过 10 个时，等所有步骤结束、机器上没有其他步骤在跑，再用同一条 vitest 命令、1 个 worker 把这些文件串行跑一次，结果记在该步骤摘要的 `isolatedRerun`。本轮结论不变，仍判失败：重跑通过说明多半是负载下的偶发，反复出现就把它改为独占执行；仍失败说明是确定性失败。

## 跨工作目录排队

同一台机器、同一用户的各工作目录共用一把全量锁。直接运行 `pnpm run ci:local` 即可，工具会自动错开全量运行，无需事先查进程。已有全量在跑时，终端会显示占用者的工作目录、提交和开始时间。等待期间按 `Ctrl+C` 只取消本次排队，不影响持锁进程，也不会产生检出或回执。

- 默认全量、`--no-reuse` 和单独使用 `--working-copy` 都会排队。`--working-copy` 虽然不产生合入回执，仍会执行全部任务。
- 预检 `--changed`（包括搭配 `--working-copy`）、`--workflow`、`--job`、`--in-place`、`--list` 和 `--help` 不取锁。
- 取得锁后才读取当前提交和工作流，直到写完回执、完成检出清理才释放。等待时间不计入运行耗时。多个等待者会定期重试，不保证严格的先后顺序。

锁文件是 `~/.local/share/linnya/ci-local/full.lock.sqlite`。SQLite 写锁随进程退出自动释放，强杀后下一个进程可直接接手。同目录的 `owner.txt` 只供显示，接手时会覆盖残留说明。锁文件会保留，运行中删除它会让不同进程锁住不同的文件。

## 平台怎么取舍

- 矩阵里有 macOS 时只跑 macOS 组合；其余组合在汇总里列为“只能由 GitHub 验证”。
- 固定在 Linux 上的任务（架构门禁、公共包检查等）按可移植任务在 macOS 上跑；步骤条件里的 `runner.os` 一律按 `macOS` 判断。macOS 文件系统默认不区分大小写，导入路径大小写这类只在 Linux 暴露的问题仍要看 GitHub。
- [第三方许可清单](../../../release/README.md)需要 macOS arm64 的可选依赖。`ci.yml` 在 macOS 公共测试第一分片安装后执行 `guard:ai-sdk-third-party-notice`，本地全量和预检合并分片后各执行一次。门禁只读安装图，其他平台会说明跳过全文比对的原因。
- 只在 Windows 上跑的任务跳过。
- `uses:` 的外部 action（checkout、setup-node、Rust 工具链等）不执行，由本机开发环境提供；Node 版本以 `.nvmrc` 为准。
- 条件或命令里出现本地拿不到的值（`needs.*`、`github.*`、`secrets.*` 等）时，步骤标为“本地无法判断”并在汇总列出，不猜测。

## 并行与串行

所有任务共用同一份检出（GitHub 上每个任务各有一台机器），所以每个 `run` 步骤都在 [`definitions/localCiSchedule.ts`](./definitions/localCiSchedule.ts) 里按「工作流 → 任务 → 步骤名」声明类别，运行时不猜：

| 类别 | 含义 | 调度 |
| --- | --- | --- |
| `static` | 只读受 Git 跟踪的源码：lint、typecheck、架构门禁、Canvas 结构门禁、`renderer-ui` 及只读包检查、脚本单元测试。在 GitHub 上它们都排在本任务任何构建之前，不可能依赖未准备好的源码导出 | 随时填空位，可以和构建同时跑 |
| `build` | 写共享产物：装依赖、WASM/Backend/Main/Renderer/CLI 构建、Canvas Worker、官方插件打包、`schemas` 与 `provider` 包构建/pack-smoke（需重建各自 dist，Canvas Backend 运行时从 dist 解析 `@app/schemas`） | 一次一个；运行时不跑任何 `test`；有构建在等时不启动新测试 |
| `test` | 运行时读产物：合并后的公共测试、除 Canvas 外的仓内插件测试、Canvas 业务与 Host 持久化用例、CLI 对 bridge 验证 | 构建全部完成后并行；合并后的公共测试单独占用测试资源，不与其他测试重叠 |
| `loadSensitive` | 测量绘制计数、DOM/位图与像素、帧，或真实进程生命周期：Canvas 绘制计数探针及其计数校验、DOM/位图比对、身份牌像素、隔离产物冒烟，真实 Runtime 生命周期与审批 | 其他类别的步骤全部结束后才开始，所以排在最后；彼此之间最多同时运行 4 个（`--load-sensitive-concurrency 1` 恢复逐个独占）。不能写共享产物：需要构建的拆成单独的 `build` 步骤，对话实跑在 CI 里用 `--no-build` 启动探针 |

负载下偶发失败比慢更糟：某一步在并行下不稳定时把它改成 `loadSensitive` 或 `build`，不要加长超时。负载敏感步骤只在彼此并行时出问题的，先用 `--load-sensitive-concurrency 1` 复现，再决定是否调低默认值（取值依据写在 `definitions/localCiSchedule.ts`）。工作流新增的 `run` 步骤没有声明时按 `loadSensitive` 单独执行并在开头提示；`__tests__/localCiSchedule.test.ts` 对照真实工作流检查声明没有遗漏或过期。

**开发构建排在正式构建之前**：两者写同一份 `dist`，GitHub 上在不同机器，本地共用一份检出。带 `dev:electron --build-only` 的任务排成第一条执行线（见 `LOCAL_CI_DEVELOPMENT_BUILD`），正式构建随后写入，真实 Runtime 等测试读到的才是正式产物；对话实跑用 `--no-build` 启动，在本地因此也跑在正式产物上，开发产物由 GitHub 覆盖。

**测试分片合并**：同一任务的矩阵组合除 `vitest run ... --shard=K/N` 外完全一致、且分片正好覆盖 1..N 时，本地合并为一条执行线：相同的构建步骤只跑一次，分片步骤合并为去掉 `--shard`、`--maxWorkers` 换成本地 worker 数的一次运行（vitest 分片按文件划分，全部分片的并集就是不带 `--shard` 的同一条命令）。缺分片或其他步骤有差异时不合并，各组合照常执行。

公共测试分为普通用例和真实进程用例（真实 CLI，以及同时开多个进程争写的用例）。两组使用同一份文件清单定向包含或排除，分别合并各自的分片；真实进程组由调度器独占，合并后仍使用一个 Vitest worker。独占范围是本次 CI 的步骤，其他工作目录独立调度。普通开发环境仍能直接按文件运行全部用例。

**回执**：`summary.json` 的 `results` 仍为计划里的每一步（含每个分片）各记一条：合并分片的每一条都带 `mergedRun`，非主分片带 `reusedFrom`；`mergedTestRuns` 记录覆盖的分片、各分片原命令、实际命令、worker 数和 vitest 汇总行。失败按真正执行的那一步只算一次。`schedule` 记录核数、并行上限和 worker 数。

**进程回收**：每一步在自己的进程组里运行；命令退出后回收组里残留的子进程，中断时整组 SIGTERM，宽限期后 SIGKILL，等所有组退出再回收检出。

## 前端快速验收

macOS 干净全量默认执行这道本地门禁。临时检出建好后，在安装和构建前，调用[前端套件入口](../../../e2e/frontend-suite/local-ci.mjs)，按检出提交与 `origin/main` 的共同祖先固定场景 ID。路径映射只在[场景定义](../../../e2e/frontend-suite/definitions/scenarios.mjs)维护。纯文档、空差异和没有关联场景的改动会报告原因，不启动探针。缺少参照或登记不完整会报错。Windows 和 Linux 明示“不在本平台运行”。

等工作流的负载敏感步骤和隔离重跑全部结束，再串行执行选中场景。只读[本机平台基线](../../../e2e/README.md#关键画面与基线)，缺图、差异超限、失败、漏跑、跳过或缺少本轮回执都会阻止全量通过。即使代码相同，参照提交和本机基线也可能变化，因此前端结果不参与执行线复用。旧线全部沿用时，按需补装锁定依赖和构建开发产物。

总回执的 `frontendPlan` 记录共同祖先、原因、ID 和选择用时，`results` 的 `local/frontend-quick` 记录执行用时、结果和验收目录。逐项耗时与截图差异见该目录的 `summary.json`。`--changed`、`--job`、`--workflow`、`--in-place`、`--working-copy` 和 `ci:quick` 都不启动这一步。手动复现见[按改动运行前端快速验收](../../../e2e/frontend-suite/README.md)，完整套件留到发布前单独运行。

## 用例耗时预算

GitHub 的 macOS 测试分片（2 个 worker）比本机慢 4–5 倍，本机 1 秒多的用例到那边会贴着 5 秒的默认上限、时过时不过。本地 CI 在汇总末尾列出耗时贴近自己超时上限的用例，推送前就能看到：

- **高风险**：耗时达到上限的 50% 以上；**注意**：25%–50%。终端列出全部高风险和前 10 条注意，完整清单在 `summary.json` 的 `testTimeBudget`，旁边写着本轮负载均值（负载高时所有用例都变慢，比例跟着偏高）。
- **只提示**：不影响本轮通过与否，不进运行历史，回执合同不变。
- **怎么来的**：本地 CI 给每一步设置 `LINNYA_TEST_TIME_BUDGET_DIR`（本轮运行目录下的 `test-time-budget/`）；根 `vitest.config.ts` 看到它才挂上[耗时预算报告器](../../../test-runner/features/test-time-budget/testTimeBudgetReporter.ts)，插件的 Vitest 配置继承同一段，所以合并测试和各插件测试都覆盖。报告器用 Vitest 公开接口读每条用例生效的上限（显式值或配置默认值）与实际耗时，每个 Vitest 进程结束时写一个文件。GitHub 上不设这个变量，行为不变；命令行另指定 `--reporter` 的步骤不记录。
- **覆盖不到**：`beforeAll` / `beforeEach` 等钩子的超时、不走 Vitest 的测试、只在 Linux/Windows 上跑的任务。
- **起假命令的用例**：macOS 对每个新建的可执行文件第一次运行都要做一次系统安全检查，实测空闲时约 0.3 秒、负载下超过 1 秒，就地改写同一个文件不会再查。同一条用例要多个假命令时，让它们链接到同一个文件。
- **被标出后怎么办**：先减少用例的工作量（同样的结论用更少的轮次或更小的夹具得出）；确实需要这么重的，给这条用例写显式上限，并在注释里写本机与 GitHub 的实测耗时。不要调大全局默认上限，那会把别处真正变慢的问题一起盖住。阈值的依据写在 [`testTimeBudget.ts`](../../../test-runner/features/test-time-budget/definitions/testTimeBudget.ts)。

## 预检

`--changed <ref>` 是开发期的快速检查，不是全量的替代：

- 默认跑 `ci.yml` 的 `architecture`、`packages`、`test-shards` 三个任务：全仓 lint 与架构门禁、公共包和插件检查、公共测试。
- 改动文件落在 `packages/plugins/canvas/` 下、且未用 `--workflow` / `--job` 缩小范围时，额外从 `canvas-regression.yml` 的 `deterministic` 任务挑出 `Check Canvas architecture and frame closure`（即 `guard:canvas`，仅几秒）及其前置 `Install dependencies`（同轮与 `ci.yml` 自动去重），不拉入整条画布回归。未改动画布插件时不加入这一步。
- 公共测试加 `--changed <共同祖先>`，由 Vitest 按模块依赖图只选依赖了改动文件的测试。判断改动文件范围时，默认干净检出只看 `<共同祖先>..HEAD` 的已提交改动；带 `--working-copy` 或 `--in-place` 时包含未提交和未跟踪文件，与本次实际受检内容一致。
- 负载敏感步骤（真实 CLI 进程等）、画布其余回归步骤（构建、Host 持久化、像素与绘制探针、隔离产物）、对话实跑和平台构建不跑。

Vitest 的依赖图看不到子进程里加载的代码、按路径运行时读取的文件，所以预检可能漏掉这类测试。它的运行 `fullScope` 为假，不满足 main 门禁；合入前仍要跑一轮全量。计划改写见 `functions/buildLocalCiPreflightPlan.ts`。

## 相同输入不重跑

同一份代码（同一个 `tree`）重跑时，上次整条通过的执行线直接沿用结果，只执行没通过或没跑过的线。常见场景是一轮里某个任务偶发失败或被网络卡住：重跑只花失败那条线的时间，不再从头跑八分钟。

- **复用的单位是执行线**（一个 GitHub 任务）。本地所有任务共用一份检出，后面的步骤依赖前面步骤留下的依赖与构建产物；GitHub 上每个任务也是在新机器上自带全部前置步骤。所以一条线要么全部沿用，要么带着自己的装依赖、构建从头执行，不会缺前置产物。跨线共用的 schemas 编译、Canvas 制品只认本轮写下的凭据，被沿用的线没有执行，消费者会自己构建。
- **输入键**：被测代码的 `tree`（整个仓库，含工作流、CI 脚本和锁文件），加上这条线的步骤定义（命令、环境、条件、合并方式），加上 Node 版本、系统版本和 CPU 架构。任何文件变化都让所有线重跑；改了 `--test-workers` 等参数的线也重跑。计算见 `functions/localCiLaneReuse.ts`。
- **来源**：只看本工作区 `_dev_data/ci-local/` 里同一 `tree` 的干净检出运行，取最近一次整条通过的。`--working-copy`、`--in-place` 的运行不作为来源，自己也不复用。保留规则决定能往回找多远。
- **回执**：沿用的步骤 `outcome` 照抄来源，带 `reusedRun`（来源运行目录）和 `reusedFrom`（来源里的步骤 key），耗时记 0。`summary.json` 的 `lanes` 记每条线的输入键、结果和沿用来源，`toolchain` 记工具链；`clean`、`fullRun`、`passed` 的判定不变，所以合入门禁不用改。门禁含义从“这一轮里每一步都通过”变为“每一步都在这份代码上通过过”。
- **兜底**：`--no-reuse` 跑一轮全部重新执行的全量；GitHub 推送后的完整矩阵不复用。

## 用法

```bash
pnpm run ci:local --list                 # 只看计划
pnpm run ci:local                        # 全部 macOS 步骤
pnpm run ci:local --workflow ci          # 只跑 ci.yml
pnpm run ci:local --job architecture     # 只跑一个任务
pnpm run ci:local --in-place --job architecture
pnpm run ci:local --concurrency 1        # 一次只跑一步（排查并行问题）
pnpm run ci:local --test-workers 8       # 合并测试的 vitest worker 数
pnpm run ci:local --working-copy --changed origin/main   # 预检：静态门禁加受影响的公共测试
pnpm run ci:local --no-reuse             # 不沿用之前的通过结果，全部重新执行
```

默认并行上限 4，合并测试的 worker 数为“核数 - 6”（至少 2），给并行的源码检查和系统留出余量，负载敏感步骤之间最多同时 4 个；也可用环境变量 `LINNYA_CI_LOCAL_CONCURRENCY`、`LINNYA_CI_LOCAL_TEST_WORKERS`、`LINNYA_CI_LOCAL_LOAD_SENSITIVE_CONCURRENCY` 设置，命令行参数优先。

日志在 `_dev_data/ci-local/<时间>/`：每个执行步骤一个日志文件，`summary.json` 记录全部结果；失败时终端打印失败摘要。有失败或中断时退出码为 1。`summary.json` 的 `tree` 按代码内容标识被测提交，`fullRun` 表示没有用 `--workflow` / `--job` 缩小范围且计划里每一步都有结果，`passed` 表示没有失败也没有中断；`clean`、`fullRun`、`passed` 同时为真，才说明全部本地 CI 在这份代码上通过。`summary.json` 还记录起止时间 `startedAt` / `finishedAt`、`fullScope`（没有用 `--workflow` / `--job` / `--working-copy` / `--changed` 缩小范围；被中断的全量运行仍为真，而 `fullRun` 为假）和 `load`（运行期间每 30 秒采一次 1 分钟负载：核数、样本数、均值、最大值）。`Ctrl+C` 会停掉所有正在运行的步骤并回收临时检出。运行被强制结束（`SIGKILL`、agent 停掉后台任务）时来不及回收；下一次启动会先回收进程已退出、又没用 `--keep` 保留的检出（每份约 1.6 GB）。

## 结果保留

每次运行（`--list` 除外）开始时，对本工作区 `_dev_data/ci-local/` 做一次清理，目录不会无限增长。满足任一条的运行目录保留，其余删除：

1. 最近 20 个运行目录（含本次，不论结果），便于对比失败；
2. 每个“受保护代码”最新的一份通过的完整回执（`clean`、`fullRun`、`passed` 同时为真）：受保护代码是本次运行的 `tree`，加上本仓库所有 worktree 当前 HEAD 的 `tree`；
3. 最近 7 天内开始的所有通过的完整回执。

上面“通过的完整回执”的条件是对外的回执合同：本机工具可以按代码内容 `tree` 在各 worktree 的 `_dev_data/ci-local/*/summary.json` 里查找通过的完整回执，例如合入或推送主分支前确认这份代码跑过完整本地 CI。规则 2、3 保证这类查找还可能用到的回执不会被清理：待合入分支顶端、本地 main 顶端的回执属于某个 worktree 的 HEAD；分支继续前进后，旧回执仍在 7 天窗口里。失败、中断、只跑了部分任务或读不出回执的旧运行只受规则 1 保护，超出就删除。名字不是运行时间戳（如 `2026-11-19T10-30-55`）的条目不动。清理失败只提示，不影响本次运行。判定是 `functions/selectLocalCiRunsToPrune.ts` 的纯函数；修改通过条件就是修改回执合同，依赖它的本机工具要随之更新。

**运行历史**：每次运行（`--list` 除外）结束时，向 `_dev_data/ci-local/history.jsonl` 追加一行：运行目录名、起止时间、提交与 `tree`、`clean`、`fullScope`、`fullRun`、`passed`、`interrupted`、用时、负载、沿用上次结果的执行线数 `reusedLanes`（大于 0 时用时只含重新执行的线，统计用时趋势时应排除），以及失败步骤（`任务 › 步骤`、调度类别、是否网络原因、隔离重跑结果；复用别的步骤结果的失败只算一次）。它不是运行目录，上面的清理不会删它，所以运行目录只留最近一批时，仍能看几周的通过率、用时和偶发失败趋势。本机工具按行里的版本号 `v` 读取，改字段含义时把版本加一；格式定义在 `definitions/localCiHistory.ts`。

## 结构

- `functions/evaluateWorkflowCondition.ts`：仓库工作流用到的 GitHub 表达式子集（`runner.os`、`matrix.*`、`steps.<id>.outcome`、`always()` 等）；其他写法抛出“本地无法判断”。
- `functions/buildLocalCiPlan.ts`：工作流 → macOS 本地计划。
- `definitions/localCiSchedule.ts`：每个步骤的调度类别与默认并行参数。
- `functions/buildLocalCiLanes.ts`：计划 → 执行线；分类、去重指纹、测试分片合并与覆盖检查。
- `functions/pickLocalCiStarts.ts`：按类别决定下一批启动哪些步骤；worker 数与并行上限的取值。
- `functions/buildLocalCiPreflightPlan.ts`：预检的任务范围与计划改写。
- `definitions/localCiReuse.ts`、`functions/localCiLaneReuse.ts`、`orchestration/readLocalCiReuseSources.ts`：相同输入不重跑的输入键、来源选择、线回执与读取来源。
- `orchestration/withLocalCiLock.ts`：跨工作目录的全量互斥与等待提示。
- `orchestration/prepareLocalCiCheckout.ts`：临时干净检出。
- `orchestration/localCiFrontend.ts`：在检出中选择前端快速场景、串行运行并核对本次回执。
- `definitions/localCiRetention.ts`、`functions/selectLocalCiRunsToPrune.ts`、`orchestration/pruneLocalCiRuns.ts`：运行结果保留规则、纯函数判定与实际清理。
- `definitions/localCiFailureDigest.ts`、`functions/summarizeLocalCiFailure.ts`：失败摘要的结构、长度上限，以及从步骤日志生成摘要的纯函数。
- `definitions/localCiHistory.ts`、`functions/buildLocalCiHistoryEntry.ts`：运行历史的行格式、负载汇总与从步骤结果生成历史行的纯函数。
- `orchestration/runLocalCiPlan.ts`：并行执行、日志、去重、进程回收、证据复制、失败摘要、隔离重跑，以及回执与历史的写入。
- `definitions/localCiTestTimeBudget.ts`、`functions/summarizeLocalCiTestTimeBudget.ts`、`orchestration/readLocalCiTestTimeBudget.ts`：用例耗时预算的回执结构、分档与终端输出的纯函数，以及读取本轮记录文件。
- `bin/local-ci.ts`：命令入口与汇总输出。
