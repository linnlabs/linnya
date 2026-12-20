# 同一 Agent Run 的持久恢复

本应用用例协调 Flow、Linnkit 和持久化 owner，不属于 Audit。执行断点及原输入在生产中也必须可用。恢复不是发送用户消息：保留原 run
/ turn，只创建新的 execution attempt。

自动重试、持久暂停、交互响应和新发送的统一行为矩阵及跨模块修改地图见 [Conversation 执行恢复规范](../../../../../docs/conversation-platform/13-retry-and-resumption.md)。本模块保持恢复输入、兼容性、工具结果和持久断点的 owner，不拥有 LLM 自动重试循环。

## 输入合同

`RunDescriptor`
保存原注册 AgentSpec、请求增强后的非秘密输入、模型身份、权限快照、执行策略以及原 history
/ incoming fact
ID。Conversation 历史继续由 EventStore 拥有，不复制到描述中；调用方显式注入而没有 durable
fact 的上下文仍属于必要请求输入。描述只存原始输入，不维护第二份 Graph 位置或预算进度。凭据仅可保存正式 owner 引用，恢复时重新解析秘密。

系统提示在首次接纳时物化，包括当时的时间与 Skill catalog。Generic
task 与显式支持冻结输入的 custom
task 使用相同快照；恢复不重新运行 enricher，不重新读取命令权限设置。Agent
/ 模型 / 插件 /
Skill 的必要能力发生不兼容变化时，保持原运行受阻，禁止悄悄换成最新默认值。

研究专用交接与旧 Host 调度已撤回，不再通过旧配置解析器放行暂停运行。研究配置变化与其他 Agent 一样触发通用能力不兼容错误；保留原身份、历史和资源，不以新提示或工具续跑旧任务。定义已删除的旧版深度研究运行不进入本兼容检查，由 Flow 在继续时明确终止（见 [Flow](../../adapters/flow/README.md)）。

不请求模型的运行（Host 直接调用，工具批次结算后即结束，判定见 `functions/runCompletesWithoutModel.ts`）不绑定模型：调用方没有指定时描述里没有模型身份，接纳与续跑都不要求模型目录里有可用的聊天模型；其余运行缺少模型身份仍视为描述损坏。

普通运行的兼容校验包含接纳时已启用的插件、候选对话模型，以及启用 Skill 时的可调用目录。缺少原能力或原配置发生变化时，继续请求在创建下一 execution 前拒绝。兼容性拒绝携带稳定错误码 `RUN_RUNTIME_INCOMPATIBLE`，HTTP 控制入口在拒绝体中返回同名 `error_code`；CLI 仍映射为 `capability_unavailable` 及已识别的原能力变化原因。

默认 Agent 的 Host 单次批次若不绑定模型，并以持久 inode 请求同项目内建 Markdown 的文本视图，接纳描述会记录固定读取范围。原 Agent 定义、`read_file` 装饰器及其声明依赖受版本校验。此正文路径沿用原上下文，v2 记录实际可进入的贡献，Agent 工具名单中只比对该次 `read_file` 的授权。v1 仍按接纳时的口径比较绑定迁移和完整工具名单。此路径到工具批次结算即结束，无需聊天模型目录和 Skill。按路径、结构化文档视图和插件文档读取仍按普通范围接纳。既有描述没有范围标记时，沿用原版本校验。

启停、卸载与安装刷新共用原运行的贡献范围。卸载在排空资源之前核对撤下贡献后的集合，尚未登记的新制品须在实际装配后才可用于判断。远程更新已落盘、旧版仍在服务时，原读取依赖该插件就结算取消；原读取与该插件无关且当前贡献仍匹配时保留断点。重开后按实际加载的贡献重新验证。新版若新增 `read_file` 装饰器，旧断点在创建新 execution 前受阻。其余活跃运行（含暂停）按插件生命周期规则处理。范围校验通过后，依旧按下文的已提交结果凭据和当前重试权限处理原调用。

[桌面与无头验收场景](../../../../../scripts/e2e/bundled-plugins/fixed-read-run-isolation.acceptance.mjs)通过 `--plugin=canvas` 或 `--plugin=slides` 选择真实制品，默认验证启停，追加 `--uninstall` 验证保留数据卸载及同版重装。两个宿主共用同一份中断快照。验收通过 `MODEL_REGISTRY_DEFAULTS_PATH` 将 [源码默认模型目录](../../../../domains/model-catalog/features/default-catalog/assets/default_models.json)传给两个隔离宿主，并通过 `LINNYA_BUNDLED_PLUGIN_ROOT` 指定源码工作区下 `extraResources/plugins` 的绝对路径，让无头宿主按同一可信来源核验从桌面接手的制品。

[后台送达](../conversation-delivery/README.md)起轮时，描述符中的 `deliveryEventIds` 固定本次接纳的通知身份，命令权限已取主控上限与目标策略的交集。初始断点前恢复使用原批次，已提交后从历史读取。后台起轮与用户输入共用前台互斥，接纳事务同时登记对应的被派运行。

## 执行合同

事实与 checkpoint 通过
[execution-commit](../../adapters/persistence/execution-commit/README.md)
在同一 SQLite 事务中保存。外部效果不在该事务内：意图先保存，未知结果交给实际 owner 对账，不能凭参数相同重做。重启只重建暂停 / 审批状态，不启动执行；继续必须经过唯一 activation
admission。

审批生命周期由 Host 拥有：`requires_user_interaction`
与等待断点提交后才写 awaiting_user。启动时补齐“等待断点已提交、生命周期未写”的窗口，沿用原 interaction 与 token；若正式响应已经与激活原子提交，则保持可继续状态并消费原响应，不能重新要求审批。

Descriptor 的持久写入和启动恢复、Flow 控制、资源保留必须一起装配；只有完成该组合，才可将运行标为用户可恢复。旧数据缺少描述不可用聊天历史猜造。当前实施状态以生产 composition
root 与业务集成测试为准，孤立 adapter 通过测试不代表产品端到端恢复已经完成。

## 用户控制与连接

空输入框运行中显示暂停；安全收口后显示继续。暂停先持久化意图，再中断当前 attempt，收口前不能继续。继续使用原 run/turn 与新的 execution，不调用
`/next`，不写 user_input。有可发送草稿时走普通 Send；原暂停 run 与新请求通过同一 admission 事务替代，失败保留草稿与断点。仅编辑草稿不取消旧运行。HITL 仍须正式 interaction
response，继续不代表批准。

HTTP 的 pause 携带 expected_execution_id，continue 还携带 expected_updated_at；后端在控制锁与持久提交边界验证，不用时间戳单独判断旧命令。对话的 SSE 关闭只停止投递，不取消运行。Renderer 在没有 reader 时观察原 run 状态；Backend 不可达显示重连，不伪造 failed 终态。重启先恢复控制态，等待用户继续，不自动发起模型或工具调用。

Conversation CLI 的 `resume <conversation-id> --run <run-id>` 先读取 exact
settled pause，再把观察到的 execution/update fence 交给同一 Host
continue 流程。CLI 仅等待新的 execution
ownership 接纳，后续运行仍归 App；它不以 send 冒充恢复、不写 user_input、不批准 HITL，也不解释或跳过未知工具副作用的 receipt/reconcile 门禁。

## 副作用支持范围

| 原调用状态                     | 当前动作                                                  |
| ------------------------------ | --------------------------------------------------------- |
| 模型请求中断或未开始的工具     | 从最后提交位置发起新 attempt，保留累计预算                |
| 已返回且保存了完整字符串结果   | 读取原 run/tool-call receipt，提交原结果，不再次执行      |
| Markdown create / write / edit | 原结果与文档、pending、批注同事务；结果保存失败整体回滚   |
| 未完成 child                   | 按原 parent/call/批次位置重建同一 child，从自己的断点继续 |
| 已完成 child、父级尚未结算     | 保留并读取 child 的原 yielded 结果，不重跑                |
| 未知 Shell / 外部 / 插件效果   | 无可靠结果凭据即受阻，不凭 PID、stdout 或参数重放         |

主运行与 child 使用同一恢复合同。恢复器先读原 run 与调用的持久凭据，已有结果直接结算，同事务 owner 证明未提交时沿用原事务重试。仅在结果未知时才询问当前重试授权。授权方核对宿主允许重读的能力或已批准、当前启用且实际装配的插件读取声明，可以拒绝新的执行。历史引用由已提交的工具事件与引用归属记录重建，读取历史不消耗重试授权。

纯读取白名单允许重读当前数据，不承诺历史内容冻结。尚未返回的插件写入、结构化图片结果、失效进程内 asset
claim 不具备通用恰好一次保证；明确受阻时可解决能力问题后再继续，或发送新消息/显式取消结束旧运行。不能为“继续”伪造成功、自动批准或覆盖用户后续编辑。没有恢复描述的旧历史不会复活。缺少或损坏的必要输入保留诊断证据，并隔离该 run；不阻塞其他对话。运行中模型的同一请求可重试，但无法恢复已销毁的网络 token 流。

## 存储与释放

所有结构化恢复状态复用 Workspace
SQLite，不是新的审计数据库。原始必要输入含用户正文，其保护等级与正常 Conversation 数据相同；秘密只经凭据 owner 解析。

启动维护先识别非终态 root 的整棵 run
tree，再清理过期数据。checkpoint、descriptor、原 tool
receipt 保留到 root 终态；已完成 child 也在保护范围。ToolOutput 与已封口 Command
artifact 按会话保护，因为原上下文可能引用更早结果。已提交附件/图片依靠 Assets 的正式 event
links 保留，不把未消费的进程内 claim 当成可恢复引用。

根终态先落盘，随后收口暂停 child、释放 child 断点/描述，最后释放根；中途崩溃可重试。释放用例接收执行器的窄
`clearCheckpoint`
能力：运行中的 Host 必须调用 Graph 的公开清理入口，同时释放进程内 local、历史引用与工具上下文，不能只删除 SQLite 断点。普通回答、手动工具批次的 yielded 结果与未写入对话的运行都遵循这条终态合同。暂停和等待用户时仍保留恢复状态。启动回收尚无上一进程的 Graph 对象，才只注入持久断点清理。当前 child
Graph 为单次调用对象，根执行器清理对应 child
key 是释放共享持久断点，不表示跨实例访问 child 内存。Events、用户文档和最小累计 run
cost 不随断点释放而删除；随其正式 owner 生命周期管理。用户明确删除对话仍先阻断 ingress、停止执行，再删除事实与资源。

[文档审阅等独立运行](../../adapters/flow/README.md#21-无对话的独立运行)随请求断开而取消，没有可供继续的对话或 descriptor。进程异常退出后，Supervisor 将仍在执行的独立运行结算为 `failed / RUN_ABANDONED`。启动装配按登记归属清除遗留的独立运行断点，包括有待执行工具的断点，避免重放已写入文档的操作。

## 验证与当前限制

真实崩溃夹具先完成 Vitest 冷编译和 Host/数据库装配，再报告就绪；父进程分别给启动 60 秒、就绪后的业务执行 20 秒。看门狗只发 SIGTERM，只有夹具在已提交边界自行发出的 SIGKILL 才能通过恢复验收。

Flow 的 `flow.durable-continuation.integration.test.ts` 和
`flow.process-crash.integration.test.ts` 使用真实 SQLite、生产 Audit
off、正式 npm
Graph 与脚本模型，覆盖 SIGKILL、提交失败、审批两个崩溃窗口、原 child、预算、未知效果、重复激活与新消息替代。Renderer
interactive-run 测试覆盖主按钮、断线观察和迟到响应隔离；Workspace owner
lock 有真实跨进程竞争验收。 `flow.terminal-resource-release.integration.test.ts`
连续运行普通回答和手动工具批次，验证终态经执行器公开入口释放资源，同时保留可回放事实；不能仅以数据库断点已删除判定清理完成。
`flow.auxiliary-run-settlement.integration.test.ts` 覆盖不写入对话历史的无工具 Agent 运行、带工具多步运行与独立文档审阅：记为完成、无失败事件、不留断点。

工作区互斥只针对本机文件系统，不支持共享网络盘多机写入。Backend 仍由 Desktop 启动并提供部分能力；这里不实现独立常驻 daemon、开机调度或新的审阅 UI。工具注册目前仍有静态聚合的导入顺序耦合，独立工具入口测试必须经 Host 装配；不能据单文件加载成功推断完整产品启动。兼容性按已声明 Agent/模型/插件/Skill 身份校验，不是全环境可复现快照。

运行请求中的 `modelPurposeSnapshot` 与对话模型身份一同保存。首次 child 接纳复制父 descriptor 的四项用途 ID；child 恢复只使用自己的 descriptor，不能继承调用方临时 ToolContext 中更新后的设置。缺少快照不从当前全局配置回填；只读和不需模型的操作仍可执行。
