# Workspace Mutation Bus

Workspace Mutation Bus 是 linnya 的工作区事实变更通知机制。它不是一个单独业务模块，而是一条 app-level 基础设施链路：后端在 Project、workspace node、document version 真实写入成功后发布 typed event；前端根据事件刷新项目列表、文件树、当前文档 surface 和 Markdown pending revisions。Project 事件保留独立的 domain 合同，只复用这条传输链路。

它的目标是让 UI 感知“工作区发生了什么事实变化”，而不是猜“哪个 agent / tool 可能改了东西”。因此主 agent、subagent、用户手动操作、插件 hook、后台编排只要落到同一写入层，就会走同一刷新机制。

设计与分阶段落地过程通过 Git history 追溯；本文是当前唯一维护规范。

## 职责边界

Workspace Mutation Bus 负责：

- Project 创建、修改与空项目删除后的项目列表刷新；
- workspace node 结构变更：创建、重命名、同项目移动、跨项目转移、删除；
- Markdown 文档 pending revision 或正式 version 变化；
- 插件文档正式 version 变化，如 Slides / Sheet；
- 当前打开文档 surface 的刷新触发。

Workspace Mutation Bus 不负责：

- conversation SSE、`tool_output`、`subrun_trace` 的 agent 运行协议；
- Sheet ops 的实时同步主链，Sheet ops 继续走 `sheet-ops-appended`；
- 具体文档如何重新加载或恢复视图，bus 只替换触发，不替换各 domain 的执行层。

## 文件地图

```text
packages/schemas/src/
├─ project-mutation-events.ts            # Project 领域事实契约
└─ workspace-mutation-events.ts          # 组合事件的跨端传输契约

src/domains/projects/
├─ definitions/projectMutationPublisher.ts
└─ features/lifecycle/orchestration/createProjectLifecycle.ts

src/features/workspace/
├─ definitions/workspaceMutationPublisher.ts
├─ node-transfer/orchestration/transferWorkspaceNode.ts
├─ functions/createWorkspaceNodeMutationEvent.ts
├─ functions/createWorkspaceDocumentMutationEvent.ts
├─ functions/observeWorkspaceMutations.ts
└─ orchestration/workspaceMutationPublisherRegistry.ts

src/electron-main/
├─ services/workspace/workspace.ts       # node.* 发布收口
└─ preload/modules/workspace-preload.ts  # onWorkspaceMutation preload API

apps/renderer/shared/
├─ ipc/workspaceMutationSubscription.ts
└─ ports/workspaceMutationEffectsPort.ts

apps/renderer/app/layout/
├─ composables/useWorkspaceMutationSubscription.ts
└─ orchestration/
   ├─ resolveCurrentOpenDocument.ts
   └─ workspaceMutationEffects.ts

packages/plugin-host-contract/renderer/
└─ documentMutationPort.ts               # 插件 renderer 文档刷新端口

src/plugin-sdk/
├─ backend/workspaceRuntime.ts           # 插件后端发布门面
└─ renderer/documentMutationPort.ts      # 插件 renderer handler 注册实现
```

## 事件契约

传输 union 定义在 `packages/schemas/src/workspace-mutation-events.ts`，通过 zod discriminated union 校验。
Project 事实从独立 `project-mutation-events.ts` 组合进来，不依赖 Workspace 文档树实现。

当前事件类型：

| 事件 | 语义 | 主要消费者 |
|---|---|---|
| `project.created` | 创建项目，包括实际插入默认项目 | 整个项目列表刷新 |
| `project.updated` | 项目名称或描述修改 | 整个项目列表刷新 |
| `project.deleted` | 空项目删除已提交 | 刷新项目列表；当前失效项目回到 Assistant |
| `workspace.node.created` | 新建 workspace node | 文件树刷新、New 标记 |
| `workspace.node.renamed` | node 改名 | 文件树局部刷新 |
| `workspace.node.moved` | node 移动 | 文件树 old/new parent 刷新 |
| `workspace.node.transferred` | node 或完整文件夹子树跨项目转移，携带来源/目标 project 与 `movedNodeIds` | 来源项目移除与 page 继任、目标项目根刷新 |
| `workspace.node.deleted` | node 子树软删，携带 `deletedNodeIds` | 文件树刷新、active page 继任或文件空态 |
| `workspace.document.updated` | 文档内容变化 | Markdown 正文和修订快照、插件 surface |
| `workspace.comments.updated` | [共用评论表](../src/domains/comments/README.md#通知)里这份文档的评论变化，内容没有变 | 只有显示评论的界面 |

公共规则：

- `mutationId` 必填，用于前端去重；
- Project 目录事件不按当前项目过滤；节点和文档事件使用 `projectId` 过滤当前 NavigationScope；跨项目 `node.transferred` 不设置含义模糊的 `projectId`，显式携带 `sourceProjectId` 与 `targetProjectId`；
- `source` 只用于日志观察，不能作为业务分支依据；
- `document.updated.mutationKind` 为 `version | pending | incremental`，表达真实写入语义差异。

`mutationKind` 约定：

- `version`：正式版本变化，可触发当前文档 reload；
- `pending`：Markdown pending revision 变化，只在当前打开文档匹配时应用 pending 投影；
- `incremental`：同一次 Markdown file-style 写入直接提交了 Annotation mutation；Renderer 精确同步批注 attrs，并同时刷新可能存在的正文 pending。Sheet ops 主链当前不通过它刷新。

## 后端发布规则

发布事件必须靠近真实写入层，不从 agent 或工具输出层猜测。

Agent Flow 通过 `AgentRunnerRuntimePort.workspaceMutationPublisher` 显式接收发布端口；Desktop composition 将 `BackendRendererIntegrationPort.publishWorkspaceMutation` 注入该端口。Flow 不得在执行中查询进程全局 registry，否则测试宿主、App Server 和 Electron Main 会因初始化方式不同而产生隐藏分支。

IPC 与插件后端的历史入口目前仍由 `workspaceMutationPublisherRegistry` 在 App composition 启动时安装同一发布端口。这个 registry 只解决尚未参数化的入口装配，不是新业务代码的默认依赖方式；新增 orchestration 必须优先显式注入 `WorkspaceMutationPublisher`。

### Project 目录事件

`createProjectLifecycle` 的创建、更新和实际默认项目插入负责发布事实。当前 Desktop IPC 与 CLI
均以独立事务调用生命周期，事务完成后才通知，失败不通知；组合根显式注入窄 `ProjectMutationPublisher`。
不查询 Workspace registry，不将带通知的调用嵌入外层未提交事务。若未来引入跨域原子流程，
须由该流程统一持有提交与发布边界。`deleteEmpty` 仅在无关联影响的删除提交后发布 `project.deleted`，失败回滚不发通知。完整跨域清理仍不属于项目 CLI。

### Node 结构事件

`WorkspaceService` 的节点结构方法是 node 事件收口点：

- `createNode`
- `renameNode`
- `moveNode`
- `deleteNode`

这些事件使用事务后发布模式：

1. 写入方法记录待发布事实；
2. `setTimeout(0)` 延迟到同步事务结束后执行；
3. 重查数据库确认最终事实仍成立；
4. 成立才发布，回滚或状态不匹配则不发布。

不要在外层编排重复发布 node 事件。插件后端需要创建 workspace node 时，必须通过 `@plugin/backend/workspaceRuntime` 的 `createWorkspaceService(db)` 门面拿到已注入 publisher 的 `WorkspaceService`。

跨项目转移是独立的 `node-transfer` feature，不伪装成两个 `node.moved`：

1. `inspectWorkspaceNodeTransfer` 只提供 Renderer 保存编排所需的来源事实和完整活动子树 ID；
2. `transferWorkspaceNode` 在 immediate transaction 内重复项目、同名和子树一致性校验；
3. 根节点 `parent_id` 置空，整棵子树原子更新 `project_id`，稳定 node id 不变；
4. 同一事务内清理来源项目的 VFS search index 旧 inode/path 投影；
5. 提交后重查根节点已属于目标根目录，再发布一个 `workspace.node.transferred`。

预检不是授权令牌，不能省略写入事务中的重复校验。外层 IPC、菜单或 app workflow 都不得另发 transfer 事件。

### Markdown 内容事件

Markdown 的写入入口分散，按调用点发布：

- 编辑器保存或 accept pending 产生正式版本时发 `document.updated(version)`；
- `write_file` / `edit_file` 在待审模式发 `document.updated(pending)`，同时有批注变化时改发 `incremental`。
- 自动接受时，文件工具在最终版本、修订清理和行动账本一起提交后，只发一次带版本号的 `document.updated(version)`。回滚或没有变化时不发。
- renderer 自发起的 set/clear pending 不发事件，避免回声刷新。

Markdown 规范化写入当前没有 UI 消费者，暂不发布事件。

### 评论事件

共用评论表的改动在事务提交后由[评论操作的 Host 装配](../src/app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations.ts)发布，只带文档与项目编号；没有实际变化时不发。文档类型不自己发布这个事件。

### 插件文档事件

插件文档必须在各自 persistence 层发布 `document.updated(version)`，而不是在 hook decorator 或工具层发布。

当前收口点：

- Slides：`PresentationRepository.createPresentation/saveVersion`
- Sheet：`SheetDocumentService.saveCheckpoint`

插件 persistence 同样使用 `setTimeout(0)` + 重查版本存在性，避免外层事务回滚后发布假事件。

## 传输链路

后端广播实现：

- `createWorkspaceMutationPublisher()`
- `installWorkspaceMutationPublisher(publish)`

发布前会用 `parseWorkspaceMutationEvent` 校验 payload。Backend 只调用已安装的 publisher；当前 Electron adapter 再通过 `BrowserWindow.getAllWindows()` fanout 到 `workspace:mutation` channel，迁入 App Server 后同一 data-only event 通过 reverse desktop capability 投影，业务写入层不接触 Electron。

后端也要跟着变化做事时（目前只有[把评论交给 Agent](../src/app-hosts/linnya/application/comment-agent-runs/README.md)：讨论删掉就停下运行），用 App Server composition 提供的 `subscribeWorkspaceMutations`。它由 `observeWorkspaceMutations` 接在进程唯一的发布端口上，收到的与发给界面的是同一批事件。

preload 暴露：

- `window.electronAPI.workspace.onWorkspaceMutation(callback)`

renderer 订阅：

- `subscribeToWorkspaceMutation(callback)`
- `useWorkspaceMutationSubscription()`

这条 channel 是 app 级 workspace 产品事件，不复用 conversation SSE，也不进入 linnkit runtime event / context manager。

## 前端消费规则

前端统一入口是 `apps/renderer/app/layout/orchestration/workspaceMutationEffects.ts`。

它只做四件事：

1. Project 目录事件全量刷新列表，节点/文档事件按 `projectId` 过滤当前项目；
2. 按 `mutationId` 去重；
3. 将 Project/node/markdown 事件分发到领域刷新编排或既有 action；
4. 将插件文档 version 事件派发给 renderer document mutation handlers。

具体行为：

- `project.deleted`：调用 app-level `projectDeletion`，只读刷新列表；当前导航若仍指向已删除项目，走正式导航返回 Assistant，清理该项目树与最近会话选择；其他项目不切换；
- `project.created / project.updated`：调用 `features/project-catalog` 只读刷新；不创建默认项目，不切换导航或重置草稿；
- `node.created`：`markNodeAsNew`，有 parent 时刷新 parent children，否则刷新项目树；
- `node.renamed`：刷新 parent 或项目树；
- `node.moved`：调用 `refreshAfterMove(oldParentId, parentId)`；
- `node.transferred`：当前 scope 为来源项目时按完整 `movedNodeIds` 关闭失效 runtime、刷新来源 parent 并选择相邻 page；当前 scope 为目标项目时刷新根目录；本窗口已经同步处理的事件只去重，不再重复加载；
- `node.deleted`：根据 `deletedNodeIds` 判断 active page 是否被删除，停用旧 runtime、刷新 parent 或项目树，再选择相邻 page；没有 page 时由原文档 pane 展示“暂无文件”，不能关闭或替换另一侧对话；
- Markdown 的 `pending`、`incremental` 和 `version` 在当前文档匹配时都交给 [文档会话](../apps/renderer/domains/editor/features/document-session/README.md) 重读完整快照，合并未保存输入，冲突时保留草稿。
- 插件 `document.updated(version)`：当前打开文档匹配时派发给插件 handler。
- `comments.updated`：统一入口不处理，显示评论的界面自己订阅。订阅整条总线、收到任何事件都重读的地方（被引用列表、项目管理页）要跳过它，否则每写一条评论就重读一遍。

当前打开文档的权威来源是 `layoutStore.state.activeDocument`，通过 document type registry 映射到 workspace `nodeType`。不要用 file-manager session 判断 Slides 等插件文档是否当前打开，因为不是所有 surface 都有 file-handler。

## 插件接入规则

插件接入分后端和前端两半。

后端 persistence：

- 在正式版本写入处发布 `document.updated(version)`；
- 通过 `@plugin/backend/workspaceRuntime` 的 `publishWorkspaceDocumentUpdated` 或注入的 publisher port 发布；
- 必须在事务后重查，禁止在未提交事务内直接广播。

前端 renderer：

- 在 `register*RendererPorts.ts` 注册 `registerRendererDocumentMutationHandler`；
- handler 只处理自己 `nodeType` 和 `activeDocumentType` 匹配的当前文档；
- handler 内复用本插件已有执行层，不把刷新逻辑写回 host。

当前插件策略：

| 插件 | Bus handler 行为 | 保留的非 bus 刷新 |
|---|---|---|
| Slides | `refreshDeck(documentId)` | 无 |
| Sheet | 非 dirty 时 `reloadRemoteSnapshot()` | ops 补拉与 `sheet-ops-appended` |

## 开发规范

新增 workspace/document 写路径时，按这个顺序判断：

1. 是否创建、删除、移动、重命名 workspace node？
   - 必须走已注入 publisher 的 `WorkspaceService`。
2. 是否把 node 转移到另一个项目？
   - 必须走 `node-transfer` feature；不得直接更新 `project_id`，也不得复制后删除。
3. 是否写入 Markdown pending 或正式 version？
   - 在 Markdown 调用点发布 `document.updated(pending/version)`。
4. 是否写入插件文档正式 version？
   - 在插件 persistence 层发布 `document.updated(version)`。
5. 是否只是插件内部增量状态？
   - 优先使用该插件自己的增量机制，不要塞进 workspace bus。
6. 是否只是 conversation / agent 可观察事件？
   - 不属于 workspace mutation bus。

禁止事项：

- 禁止从 `tool_output` / `subrun_trace` 解析 workspace 刷新事实；
- 禁止按 `source` 做业务分支；
- 禁止在插件工具层和 persistence 层双发同一个版本事件；
- 禁止绕开 `createWorkspaceService(db)` 直接 `new WorkspaceService(db)` 用于生产写路径；
- 禁止让 host 直接 import 插件内部 store 来刷新插件 surface。
- 禁止在拖拽或菜单成功回调中重复刷新树；提交后的结构投影统一由 mutation bus 驱动。

## 测试入口

常用验证：

```bash
npm run test -- src/electron-main/services/workspace/__tests__/workspace-mutation-events.test.ts
npm run test -- src/features/workspace/document-lifecycle/__tests__/workspaceDocumentLifecycle.test.ts
npm run test -- apps/renderer/app/layout/orchestration/workspaceMutationEffects.test.ts
npm run test -- src/plugin-sdk/renderer/rendererPorts.test.ts
```

插件 persistence / renderer 相关测试：

```bash
pnpm exec vitest run packages/plugins/slides/src/backend/persistence/presentation-repository.test.ts
pnpm exec vitest run packages/plugins/__tests__/rendererPluginBoundary.test.ts apps/renderer/app/plugins/loader/rendererHostExternalBoundary.test.ts
```

构建验证：

```bash
npm run build:backend
pnpm run build:frontend
npm run build:plugin:slides
npm run build:plugin:sheet
pnpm run guard:tsc-baseline
```

## 排查清单

侧边栏不刷新：

- 写路径是否走了已注入 publisher 的 `WorkspaceService`？
- 是否在事务回滚或状态不匹配后被重查过滤？
- `projectId` 是否匹配当前 `NavigationScope.currentProjectId`？

当前插件文档不刷新：

- persistence 是否发布 `document.updated(version)`？
- `nodeType` 是否和插件 document type 注册一致？
- `resolveCurrentOpenDocument()` 是否能从 `layoutStore.activeDocument` 解析当前文档？
- 插件是否注册了 renderer document mutation handler？

Markdown pending 不显示：

- 写路径发的是 `mutationKind: 'pending'` 吗？
- 当前打开文档 id 是否等于事件 `documentId`？
- `applyPendingRevisionsToOpenMarkdownDocument` 是否能读到 pending revision？

Sheet 被远端覆盖：

- `registerSheetRendererPorts.ts` 的 dirty 门禁应阻止 dirty workbook 全量 reload；
- ops 级同步应优先检查 `sheet-ops-appended` 和 `pullRemoteOps()`，不要直接归因到 workspace bus。
