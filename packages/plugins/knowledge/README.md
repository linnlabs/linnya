# 知识库插件

知识库拥有资料摄入、原文、检索索引、图谱和项目关联的业务规则。公共 shared 入口是 Backend 和 Renderer 共用的数据合同，不导出数据库、文件路径、模型路由或凭据。模型目录、用途配置和实际推理由 Host 提供窄端口。

## 数据合同

`src/shared/definitions` 是知识库实体、文档状态、任务与检索投影的唯一声明位置。文档的 `hasSource` 是读取时从资料仓投影的可读内容事实，不存第二个布尔字段；`KnowledgeSavedContent` 只包含文档身份、名称和完整已保存内容，不授予磁盘路径。

上传回执表示进入受管任务；是否摄入完成以任务状态为准。重建索引只重建派生向量，不替换或自动删除已保存原文。模型空间不匹配需要用户显式重建，身份未知的历史非空索引不能用当前模型配置回填。

项目摘要复用 `@app/schemas` 的只读合同。关联查询不授予跨项目资料读取权限；来源读取仍由冻结的项目身份和当前关联范围校验。历史引用证据属于 Host，停用知识库不能使已有对话中的引用证据不可读。
知识库完整清理后，Host 只保留已删除资料的稳定 ID，用于标注历史引用「来源已删除」。原文和索引仍按清理范围删除，停用或仅卸载保留数据不会写入删除标记。

Backend 与 Renderer 都消费同一 shared 合同，不能另写一份近似 schema。Renderer 只能通过本包公开入口及 `@plugin/renderer/*` 使用 Host 能力。

## 构建与运行边界

身份和版本以 `plugin.json` 为唯一真源；代码的 builtin 标记不是应用表面授信依据，Host 只授信正式装配来源。
`plugin.json` 中的 `coreAgentTools` 声明既有角色的工具、引用格式及允许恢复的读取。四个专项研究角色和两种定时运行沿用对应主角色的搜索与阅读能力。只有两项读取允许在缺少结果凭据时再次执行。

已持久化的工具事件按原名称和结果格式解码。已发布的引用工具须在 [历史引用格式](./citation-history.json) 保留名称，包括退役别名。这个文件只供历史解码。当前发行移除工具后，旧会话仍能重建原引用；再次执行或无凭据重试则服从当前授权。相同名称须保留可兼容解码的格式。

本包需要同批实现公共 SDK 的 Host；当前 manifest 的 `0.2.1` 下限仅供开发联验，不表示已发布的 0.2.1 安装包具备新增接口。正式发行前必须提高到实际包含这些 SDK 的 App 版本。
基本信息和项目关联保存失败通过 `showWorkspaceNotification` 保留到用户处理。通知选项依赖与 Renderer UI 3.42.0 同批的宿主，旧宿主会把第三参当作毫秒数。
`pnpm --dir packages/plugins/knowledge run typecheck` 使用 vue-tsc 同时检查 TS、Vue 模板与包内测试；测试使用独立的 `tsconfig.tests.json`，生产代码仍由 `tsconfig.json` 检查。
`pnpm --dir packages/plugins/knowledge run test` 从本包的 Vitest 组合根运行领域测试；Host 与知识库的联合测试位于 `packages/plugins/__tests__`，只由全仓测试入口发现。
原 Renderer 的 JS 模块保留原语言与声明合同，不因迁移全面重写；TypeScript strict 规则保持不变。

### 数据库与产物

[`src/backend/database`](./src/backend/database/README.md) 拥有 8 张业务表及首次插件迁移；Host 历史 v80 仍负责已发布数据库的列升级，插件接管不改文档 ID、项目关系或原文/向量路径。

`package.json` 的 `linnya.development` 声明使开发编排发现 Backend、3 个 Node Worker 与 Renderer，无额外 Host 插件名单。`linnya.release` 使用既有官方插件打包/随包资源流程；该标记仅表示构建装配，不授权上传或开放远程安装。

`pnpm --dir packages/plugins/knowledge run package:artifact` 构建 CJS Backend/Worker 与 ESM Renderer，生成 ZIP、SHA512SUMS 和现有内容许可清单。`guard:artifact` 复用正式插件校验，再验证 3 个 Worker 的实际构建图与 ZIP 内容；构建图留在 `dist/.metadata`，不进入发行包。

Node Worker 不继承 Backend 主线程的 SDK 模块加载钩子，数据库、推理和解析 Worker SDK 由正式构建别名内联；Host 的固定 Worker bootstrap 另行安装受限的原生依赖解析钩子。原生 SQLite、PDF.js、Canvas、Jieba 与 Sharp 使用 Desktop 已有运行依赖；PDF.js 保留完整包的 `cmaps`、`iccs`、`standard_fonts` 和 `wasm`，不另复制一份解析资源。Audio Worker 继续属于 Host。

### 磁盘存储与占用

资料在插件数据根下分三类存放，可恢复性不同。新版数据根为 `Workspace/Plugins/<pluginId>/`；manifest 的 `legacyRoots` 仅用于接管已有 `KnowledgeBase/`，而且必须和宿主的遗留根归属登记及可信装配来源同时匹配：

| 位置 | 内容 | 删除后能否恢复 |
|---|---|---|
| `Plugins/<pluginId>/source_of_truth/<docId>.source.json` | 解析结果（SoT），所有格式的资料真源 | 不能；只能重新上传原文件 |
| `Plugins/<pluginId>/originals/<kbId>/<docId>.pdf` | 仅 PDF 原件，供查看与 OCR 续跑 | 不能；且有原件不等于能恢复 SoT |
| `Plugins/<pluginId>/qdrant/storage/` | Qdrant 向量与 WAL | 能；重建索引从 SoT 重新切块并重新调用嵌入模型 |
| `Plugins/<pluginId>/qdrant/`（扣除 `storage/`） | Qdrant 运行时文件及版本产生的根级辅助文件 | 可直接清理 |
| 主 SQLite 的 8 张 owned 表 | 知识库、文档、项目关联、图谱等元数据，不含块正文和向量 | 不能；体量小 |

每个知识库最多 3 个 Qdrant 集合：块索引 `<kbId>`，开启图谱时另有 `kg_nodes_<kbId>`、`kg_edges_<kbId>`。Agent 检索只在对应图谱集合已有数据并已建好时追加图谱召回。新库仅索引正文时，仍返回正文命中及引用。块正文作为 payload（`document`）随向量存入集合，因此集合体积包含正文副本。

Qdrant（随包 1.14.1）按固定大小预先占位，再按需新增：

- 每个集合预建 2 个 WAL 段，每段 `wal_capacity_mb`（默认 32 MB）；写满后关闭旧段、新建下一段。
- 每个可追加 segment 的 payload 页和稀疏向量页各预建 32 MB；稠密向量按 32 MB 的 mmap chunk 增长。
- macOS（APFS）上这些预建文件是稀疏文件：文件长度很大，实际分配的块很少。Windows（NTFS）上不是稀疏文件（`fsutil sparse queryflag` 显示未设置），文件长度就是实际占盘。
- Qdrant 自动分段取决于 CPU 核数，每段都各自预建页面。修复前在 18 核 Mac 上自动分成 8 段，一个空集合文件长度 577 MB。图谱首次建集合按写入点数选段，索引重建对正文、图谱节点和边分别按各自总点数选段，统一用现有 1/2/4 段策略，超过 500,000 点才由 Qdrant 自动选段。已有图谱集合在显式重建时收敛。

2026-11-19 在 macOS 用随包二进制实测（1024 维稠密向量 + bm25 稀疏向量，每块约 490 个汉字的 payload，`default_segment_number=1`）：

| 状态 | 实际占用 | 文件长度合计 |
|---|---|---|
| 1 个空集合 | 0.1 MB | 132 MB |
| 3 个空集合（一个开启图谱的知识库） | 0.4 MB | 396 MB |
| 块索引 1,000 块 | 15 MB | 428 MB |
| 块索引 10,000 块 | 125 MB | 566 MB |
| 块索引 30,000 块 | 218 MB | 671 MB |
| 从 30,000 块删到 10,000 块，优化器完成后 | 112 MB | 600 MB |
| 删除集合 | 全部释放 | 全部释放 |

同日在 Windows 11 虚拟机（NTFS，2 核）用同版本 `qdrant.exe` 实测（同样 `default_segment_number=1`）：

| 状态 | 修复前（WAL 实际 32 MB） | 现行配置（WAL 16 MB） |
|---|---|---|
| 1 个空集合 | 136 MB | 104 MB |
| 3 个空集合 | 408 MB | 312 MB |
| 块索引写入 2,000 块后 | 440 MB | 344 MB |
| Qdrant 运行中删除全部集合 | 成功，全部释放 | 成功，全部释放 |

Node 的 `fs.stat().blocks` 在 Windows 上由 libuv 取 NTFS AllocationSize 换算，与上表口径一致，两端都可以用 `blocks × 512` 统计实际占用。

由此得出存储规则：

- 显示占用必须按实际分配的块统计（`stat.blocks`、`du`），不能把文件长度相加，否则 macOS 上会把空库报成几百 MB。
- 删除点只标记删除，等优化器按 `deleted_threshold`（0.2）和 `vacuum_min_vector_number`（1000）重写 segment 后才回收空间；删除整个集合则立即释放。
- 主 SQLite 删除行只把页面留给后续复用。v70 起新建的库可以增量回收，更早的库要缩小文件只能整库 VACUUM，所以清理知识库不以缩小主数据库文件为目标。
- 插件迁移进度取 `plugin_migrations` 最大版本与 `installed_plugins.schema_version` 中的较大值。整体清理数据时，删 8 张表、删迁移记录、把 `schema_version` 归零必须在同一事务完成；只删迁移记录会让重装迁移失败且不重建表。主库中没有其他表外键引用这 8 张表。
- Qdrant 配置使用 `storage.wal` 和 `storage.optimizers`。已有集合保留创建时的 WAL 设置，新集合使用 16 MB WAL；不会为修改配置而重建旧集合。删除整个 `qdrant/storage` 后重启会得到空库。

## 激活、任务与恢复

`src/backend/runtime` 持有一次 activation 的资料访问、3 类队列、图谱调度、维护与推送。
新用户在插件市场按需安装，安装后默认启用；旧用户只有 `kb_documents` 有行或原文目录有实际文件块、且没有主动卸载或待处理清理时才自动安装。空默认库和空索引可手动清理，不自动安装，也不在升级时自动丢弃。启用只读本地元数据；首次实际向量操作才通过 Host 启动 Qdrant，空库、列表和已保存内容不会启动向量服务。
失败的首次启动在当前实例保持明确失败，用户停用并重新启用后取得新的资源 owner。
向量启动失败不会伪装成空搜索结果；运行路径和原始异常只留诊断。失败按原因分为 `runtime-missing`、`data-directory-too-long` 与其他启动故障三类，分类只在 `KnowledgeVectorStartupError.kind` 一处判定，给用户的文字都从它派生：
- 界面：plugin IPC 的任何通道遇到该错误，都返回同一组 `knowledgeBase.runtime.error.vector*` 本地化键，Renderer 按当前语言显示；上传队列、编辑器引用面板的知识库检索、重建索引等共用这一份，不显示后端中文原文。
- Agent 工具：`knowledge_search` 与 `search_in_knowledgebase` 抛出英文说明（写明原因、重试无效、该请用户做什么），不夹带中文原文。工具卡里显示的就是这段英文，不随界面语言切换；要按语言显示，需要 Host 为插件工具提供错误码到本地化文案的映射，目前没有。
- CLI 与摄入失败记录：沿用 `KnowledgeVectorStartupError.message` 的中文说明。

检索只在两种情况下返回空结果：库里还没有任何资料（此时不调用模型、不启动向量服务），或嵌入和检索都成功但确实没有命中。其他任何一步失败都上抛，不再吞成 0 条结果。嵌入查询失败时，`QueryVectorBuilder` 把 Host 的 `EmbeddingFailure` 转成 `KnowledgeSearchEmbeddingError`，原因只按 Host 推理合同的失败码判定（`infrastructure/inference/embeddingFailureReason.ts`，不读错误文字）：
- 嵌入模型不可用：`model_not_found`、`route_missing`、`provider_http_404`，即模型已删除、未启用、不是嵌入模型或服务商找不到它；
- 缺凭据：`credential_missing`、`provider_http_401`、`provider_http_403`；索引重建的“认证失败”提示用的是同一份分类；
- 请求失败：其余失败码（网络、服务端错误、限流、返回内容不合法等）。
- `embedding_space_mismatch` 仍按“向量空间不一致、需要重建索引”处理，不算嵌入模型故障。

界面经 plugin IPC 收到 `knowledgeBase.search.error.embedding*` 键，按语言提示去“设置 › 模型”检查模型或密钥；Agent 工具抛出以 `Knowledge search failed:` 开头的英文说明，请求失败时按 Host 的 `retryable` 说明重试是否有用。多库聚合检索中所有库都失败时，整次检索上抛第一个失败原因；只有部分库失败时，照常返回其余库的结果（包括确实没有命中），并在 Agent 看到的结果末尾附一段英文说明，逐个写明哪个库没查到、原因是什么（已知原因用各错误的 `toolMessage`，其他失败给诊断原文），不再只写日志。

检索路径上的其他已知失败同样带原因上抛，不吞成 0 条结果：Qdrant 语义与关键词检索的任何报错；检索索引需要重建（`KnowledgeIndexRebuildRequiredError`）；嵌入模型的向量空间与已有索引不同（`KnowledgeIndexSpaceMismatchError`）；找不到知识库（`KnowledgeBaseNotFoundError`）；重排模型不可重试的失败（`KnowledgeSearchRerankError`，可重试的仍降级为保留原排序）。plugin IPC 在任何通道把它们映射为 `knowledgeBase.index.error.*`、`knowledgeBase.search.error.rerankFailed` 与 `knowledgeBase.common.notFound` 本地化键；Agent 工具用各自的英文 `toolMessage`。哪些失败算“已知原因”只在 `application/search/reasonedSearchFailure.ts` 一处登记，新增时要同时补 IPC 键映射。
Windows 上 Qdrant 数据目录（`<数据根>/qdrant`，即实际传给 Qdrant 的工作目录）超过 100 个字符时，Host 在建任何目录前拒绝启动向量服务，原因为 `data-directory-too-long`。依据是随包 Qdrant 1.14.1 的 RocksDB 不支持长路径：实测正文集合在目录 109 字符通过、110 失败，图谱集合（`kg_nodes_` / `kg_edges_` 前缀）100 通过、101 失败，取较严的 100，避免正文能建、图谱建不成。上限常量与实测记录在 Host 的 `qdrantDataDirectoryLength.ts`，升级 Qdrant 或改集合命名时要重测。
超限后本次 activation 的向量操作都给出同一提示（以上传队列为例）：显示“路径太长，把 `LINNYA_WORKSPACE_DIR` 指向更短的目录或换用更短的 Windows 用户目录，然后重启 Linnya”，停启插件不能恢复；元数据和已保存内容照常可读。正式版默认目录约为 65 + 用户目录名长度（旧资料沿用的 `KnowledgeBase/qdrant` 约 61 +），通常只有 `LINNYA_WORKSPACE_DIR` 指到很深的目录才会触发。不提供移动数据目录的功能。
知识库自己的目录或元数据准备失败时，保留用户的启用选择，普通项目仍可启动；知识库页面和工具返回明确的局部故障与修复后停启指引。该失败实例不领取向量或 Worker 资源，不自动重试；Host 数据库迁移与 SDK 装配错误仍按原来的必需服务规则报告。

真实知识库工具（包括深度搜索）正在运行时拒绝停用或升级，检查发生在启停状态/版本指针变化前。
后台摄入、图谱和重建可以取消；停用先封新任务和 Renderer 推送，再等待本插件 Worker、Host 推理和文件清理完成。桌面与 CLI Runtime 正常退出同样等待收尾，未完成导入按 Host 传入的起因说明应用退出或插件停用。
普通对话及 Audio 不受该插件停用影响。未完成摄入在真实线程结束后保留 ID、原文和 PDF，持久化为可见失败状态；不扫描或重写其他 activation 的任务。
原文存在的失败资料可查看与重建；没有 SoT 的原 PDF 不能声称重建能恢复，可重新上传。
进程崩溃或早期版本后台退出时没有停用收尾。激活时本进程尚未接纳任务（同一 Workspace 只有一个后台写入者），仍为等待中/处理中、且没有 SoT 也没有原 PDF 的文档立即标为失败并提示重新上传；已保存内容的仍交给一致性维护判断，避免把其实已完成的文档标成失败。

早期版本建库时按当时的默认维度预建了空块集合。本次激活向量服务首次就绪、任何任务拿到地址之前，没有向量空间记录且没有已完成文档的库，若集合点数经集合信息与精确计数都为 0，就删除该集合，由首次写入按实际嵌入维度创建。写入路径持有共享访问且跨 Worker 不互斥，不在那里删除重建；已有集合与写入不兼容（维度、命名向量或 bm25）时直接给出“改用原嵌入模型或重建索引”的提示，不再让 Qdrant 返回难以理解的 400。

多份文档同时写入一个新库时，几个 Worker 都会看到块集合不存在并各自创建；后到者收到 Qdrant 409。创建失败带 HTTP 状态码（`QdrantRequestError`），409 按“已被并发创建”处理，再走与已有集合相同的兼容检查：维度一致就继续写入，不一致照常提示改用原嵌入模型或重建索引；409 以外的失败照常报错。Qdrant 登记集合名后、副本就绪前的几十毫秒里，读写都返回 500（`0 of 0 read operations failed`）：读取集合信息与存在检查统一在 `readCollectionWhenReady` 里等到就绪再返回，最多 10 秒；其他 500 不等待。

管理与关联使用正式 plugin IPC，文件上传仅走 Host 固定 multipart 入口（单文件 50 MiB）。Host 完整收齐文件与字段后交给插件，队列接纳后才转交暂存文件所有权。
错误使用正式 OperationFailure/UserFacingMessage 投影；IPC 传输不确定仍与业务拒绝区分，不自动重放写操作。

Worker 依赖由 Host 固定 bootstrap 在已准入 artifact 范围解析，不能依赖工作目录、源码 node_modules 或自设 NODE_PATH。
`dist/.metadata` 的实际构建图与 ZIP 校验必须保持一致，原生 external 按 bootstrap 的精确 7 个 specifier 核对。

## 项目 CLI

[`src/backend/cli`](./src/backend/cli/README.md) 拥有 `linnya-knowledge` 的参数、项目授权和结果。
Agent 使用 [`knowledge-management`](./resources/skills/knowledge-management/SKILL.md)；Skill 随 artifact 装配与停用撤销。
CLI 只管理当前项目已关联的库。导入与索引重建使用父 Shell 冻结的用途 ID，以及 Host 按本次 invocation
授予的推理端口；这些主线程事实不进入 Worker payload、模型路由或持久化表。

全库一致性维护与历史图谱回填由界面实际使用向量功能后一次调度；项目 CLI 的首次向量操作只处理其目标，
不会顺带回填其他库。元数据读取保持冷态。取消等待本次摄入、派生图谱抽取/索引、既有重试和 Host 请求收口，
不 drain 同库用户同时发起的其他任务。返回成功还必须验证文档与图谱的持久化终态，线程结束本身不代表业务成功。
