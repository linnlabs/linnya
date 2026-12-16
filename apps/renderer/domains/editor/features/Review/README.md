# Review（审阅）模块说明

本模块用于“审阅当前文档”的侧边栏能力：选择审阅角色、配置审阅背景/目标、展示审阅结果，并将审阅结果以“批注（Annotation）”的形式落到文档块上，支持定位与删除。

入口约定：Review 属于 editor 文档工具，只能在当前打开 Markdown/editor 文档时由 AppHeader 的文档 pane 入口打开；不要把 Review 挂回对话 pane 工具组。

## 模块职责

- **审阅配置**：选择系统/自定义审阅角色（最多 3 个），填写审阅背景与目标。
- **审阅流程**：发起审阅、展示进度、取消与切换文档中止、失败提示与结果展示（顺序执行：角色 × 分段 chunk）。
- **结果联动批注**：审阅过程中由后端工具把批注写入 Markdown 文档的新版本；前端通过文档会话刷新把已落库批注合并回编辑器并推进版本基线，结果页展示批注并支持定位/删除。
- **结果筛选**：顶部 Tab 按“已选择的审阅角色”分组（`全部 + 角色`），而不是按标签（category）分组。

## AI 调用入口与 Prompt Key（重要）

- **调用入口**：统一使用 `POST /api/v1/conversation/next`（独立 Agent 流）
  - 参考：`apps/renderer/app/model-inference/orchestration/streamAgentConversation.ts`（`streamAgentRun`）
- **不传历史**：通过 `persist: false` + `historyMode: 'isolated'`（线上 DTO 为 `history_mode: 'isolated'`）隔离单次审阅运行
- **Review Prompt Key**：`PromptKeys.REVIEW = 'review'`（注册于 `packages/schemas/src/agent-config/index.ts`，请求选项字段名为 `promptKey`）

## 审阅角色（系统角色 + 自定义角色）

前端内置 3 个系统角色，并允许用户创建自定义角色：
- **系统角色**：见 `store/reviewStore.ts` 的 `availableAgents`（`logicCheck / structure / polish`）
- **自定义角色**：见 `ui/views/ReviewAgentCreator.vue`（用户填写 `systemPrompt` 和 `knowledge`）

当前实现约定：
- 后端新增通用 `agents` 表持久化自定义角色（默认且只能创建为全局，跨项目复用）
- 每次审阅调用都按所选角色逐个运行，并把 `agent_*` 字段注入提示词

角色提示词加载规则（实现约束）：
- **系统内置角色**：后端按 `agent_id` 加载“产品内置 system prompt”（每个角色单独一份）
- **用户自定义角色**：后端从 `agents.system_prompt / agents.knowledge` 加载，并注入到 review prompt 模板变量（前端不在请求里传 prompt，避免漂移/不可复现）

## Review AI 调用模式（重要）

Review 必须走 Agent 模式（`options.mode='agent'`），因为：
- Chat 模式在后端会强制禁用工具（`enableTools=false`，`availableTools=undefined`）
- Review 需要模型调用“创建批注”工具修改文档

## 为什么 Review 需要 review_run_id（与侧边栏对话不同）

`document_fragment` 里包含 `[#ref]` 的目的，是让模型能“指向具体块”。但 **文档内批注需要的是目标 root block 的稳定 ID**（文档里没有 ref 字段）。

- **review_run_id**：
  - 不是给模型用的，而是落在 annotation `meta.reviewRunId`，用于“一次审阅”分组
  - 支持后续能力：批量回滚/删除本次审阅结果、幂等去重（避免重复写入批注）

对比：侧边栏对话（`apps/renderer/domains/conversation/services/orchestration/context/contextConfig.ts`）只需要“读上下文并回答”，不需要创建批注，因此不需要 review_run_id。

## “工具自己读文档”到底是什么意思（避免误解）

这里的“读文档”**不是给模型一个“阅读工具”**，也不是 AI 主动调用某个读取工具。

含义是：当模型调用 `markdown_create_annotations` 时，**后端执行 Markdown domain 的专属工具**。工具读取正式文档，以 annotations feature 的确定性 ref 规则把 `target_ref` 反解成目标 block ID，把批注附加到对应 root block，并一次性创建一个新文档版本。写入前必须验证 fragment 携带的 `document_version` 仍等于数据库最新版本。

也就是说：
- 模型可见：只有前端注入的 `document_fragment`（带 `[#ref]`）+ “创建批注”工具本身
- 模型提交：`target_ref`（ref），不提交 `blockId`
- 后端工具内部：校验 expected version → 展平 blocks → `ref -> blockId` → 更新 root block attrs → 创建文档版本

## 后端/AI 基础设施

1. **PromptKey 与 Agent 注册**：
   - Key：`PromptKeys.REVIEW = 'review'`（`packages/schemas/src/agent-config/index.ts`）
   - Agent 定义与提示词：`src/app-hosts/linnya/agent-registry/agents/review/`（`index.ts`、`prompt.ts`、`task.ts`、`builtinAgents.ts`），确保 Review 任务只能调用 `markdown_create_annotations` 工具。

2. **工具（Tool）**：
   - Name：`markdown_create_annotations`
   - File：`src/domains/markdown/tools/create-annotations/MarkdownCreateAnnotationsTool.ts`

3. **数据持久化（Agents 表）与上下文增强**：
   - Schema：`src/features/workspace/infrastructure/sqlite/schemas/agents.schema.ts`
   - Service：`src/features/workspace/infrastructure/sqlite/services/agents.service.ts`
   - IPC：`src/electron-main/ipc/handlers/workspace/agents-ipc.ts`
   - Enricher & 请求透传：`src/features/review/enrichment/review.enricher.ts`、`src/app-hosts/linnya/adapters/flow/history-builder/extenders/review-options.extender.ts`

4. **端到端流程**：
   - 前端发起 `mode='agent', promptKey='review', persist=false, history_mode='isolated'` 请求（分段多次调用） →
   - 后端识别 Review Agent 配置，加载 `markdown_create_annotations` 工具 →
   - `MarkdownCreateAnnotationsTool` 创建包含批注的新文档版本 →
   - 前端通过 `features/document-session` 的 `refreshMarkdownDocumentSession` 拉回最新文档版本，合并新增批注并推进会话基线。

## 前端实现现状

> 本节描述的是**当前代码真实实现**，用于后续维护时快速定位。

### 总体数据流（前端）

- `ReviewSetup.vue` 点击“开始审阅” → 直接调用 `useReviewActions().startReview()`（不再经由全局 `window` 事件转发）。
- `orchestration/createReviewRunOrchestrator.ts` 负责完整审阅执行与生命周期：
  - 审阅开始前强制保存当前文档，并读取基线版本号；
  - 通过 `reviewDocumentChunker.ts` 从当前编辑器导出全文 `document_fragment`，按块分段（chunk）；
  - 以 **Agent 模式**顺序执行：角色 × chunk
    - 入口：`streamAgentRun(...)` → `POST /api/v1/conversation/next`
    - 必须：`mode='agent'` + `promptKey='review'` + `enableTools=true` + `persist=false` + `historyMode='isolated'`
    - 每段携带 `document_fragment`（含 `document_id`、当前 `document_version` 与 `[#ref]`）及 `review_run_id / agent_id / chunk_index / total_chunks / review_background / review_goal`；
  - 每次异步返回后都核对“仍是同一份文档、同一次审阅（run token、AbortSignal、`fileStore.currentFilePath` 与 `readMarkdownDocumentSessionId`）”；
  - 每段结束后读取最新版本号，并通过 `refreshMarkdownDocumentSession(editor, documentId)` 把后端已写入的批注同步进当前编辑器并推进文档会话基线，避免后续保存用旧视图覆盖批注；独立正文修改由会话层三方合并保留；
  - 全部完成后切换到 `results`。
- **取消、切换文档、失败与连续启动**：
  - **关闭面板 / 主动取消**：`cancelReview()` 中止当前审阅请求；若仍停留在原文档，先通过文档会话刷新同步已落库批注，再按 `functions/reviewRunPolicy.ts` 回到设置页（保留已选角色、背景与目标；若已有审阅批注则进入结果页），不弹错误提示；
  - **切换文档**：`ReviewSidebar.vue` 监听 `fileStore.currentFilePath` 变化并调用 `handleDocumentSwitch()`，立刻中止旧审阅并清空当前运行身份；旧审阅晚到后既不改写新文档的审阅状态，也不向新文档合并批注。已写入原文档的批注保存在数据库新版本中，切离时若原文档无未保存修改不会覆盖数据库，有未保存修改时由 `document-session` 读最新快照三方合并；之后切回原文档时 `loadMarkdownDocumentSession` 直接从数据库装载最新版本，用户可看到已落库的审阅批注；
  - **失败**：仍在原文档且属本次运行时，先同步已落库的批注，再通过全局通知显示一条本地化原因（模型与流失败复用 `@app/model-inference` 的 `describeGenerationStreamFailure`，前置保存/版本读取失败走 editor 文案表，不暴露底层技术原文）；有已落库批注时进入 `results`，无批注时回到 `idle` 设置页，不展示“暂无待处理建议”的误导空状态；
  - **连续两次启动**：新启动会先中止旧运行并标记为 superseded，旧运行的异步返回不会覆盖新运行的状态。
- `ReviewSidebar.vue` 只作为薄容器：挂载时加载自定义角色、在文档切换和卸载时调用 `handleDocumentSwitch` / `cancelReview`，并按当前文档是否已有审阅批注决定初始视图。
- `ReviewDashboard.vue` 渲染结果：
  - **结果数据源**：`annotationStore.annotations`
  - 过滤：`annotation.meta.source === 'review'`
  - Tab 过滤：按 `annotation.meta.agentId`
  - 删除：调用 `annotationStore.removeAnnotation(annotationId)`，通过 ProseMirror transaction 修改文档内批注
  - 定位：派发 `locate-annotation` 事件（携带 `annotationId`）

### 注意

- **禁止回退到 mock**：Review 不再生成 `reviewMessages`，也不再通过前端调用 `startCreatingAnnotation/confirmCreatingAnnotation` 来“模拟落库”。
- **工具调用前提**：Review 必须 `mode='agent'`，否则后端会禁用工具调用，批注无法落库。
- **document_id 与 expected version 不由模型填写**：前端在 `document_fragment` 头部携带正式身份与版本，后端解析后注入工具上下文；模型创建批注时只需要提交 `annotations_markdown`（多行 `[#ref] 批注内容`）。
- **批注 author 不再由模型传入**：后端会把当前审阅角色名注入到工具上下文，工具落库时统一写入批注 author，避免模型乱填导致不可控。
- **批注位置为何不进入文档**：`position` 是纯视图状态，由前端根据当前 DOM 计算；Markdown 文档只保存批注身份、内容、状态、回复和业务元信息。

## 目录结构（文档树）

```text
apps/renderer/domains/editor/features/Review/ (Frontend)
├── index.ts
├── README.md
├── runtime.ts                                        # 按 Pinia 实例装配 Review actions
├── config/
│   └── contextConfig.ts                              # Review 分段配置（按块分段）
├── definitions/
│   ├── reviewAgent.ts
│   ├── reviewProgress.ts
│   └── reviewState.ts
├── functions/
│   ├── reviewAgentPresentation.ts
│   ├── reviewAgentState.ts
│   ├── reviewProgressPresentation.ts
│   └── reviewRunPolicy.ts                            # 审阅批注判定、终止态视图与失败原因投影
├── orchestration/
│   ├── createReviewActions.ts                        # 自定义角色 CRUD + 审阅启停入口
│   └── createReviewRunOrchestrator.ts                # 分段执行、取消、切文档中止与会话刷新同步
├── services/
│   └── reviewAgentsService.ts                        # 自定义角色 agents IPC 访问层
├── store/
│   └── reviewStore.ts
├── types/
│   └── reviewAnnotation.ts                           # Review 结果类型（来自 annotations）
├── ui/
│   ├── ReviewSidebar.vue
│   ├── components/
│   │   └── ReviewMessageCard.vue
│   └── views/
│       ├── ReviewSetup.vue
│       ├── ReviewAgentCreator.vue
│       ├── ReviewProcessing.vue
│       └── ReviewDashboard.vue
└── utils/
    └── reviewDocumentChunker.ts                      # 从 editor 导出 DocumentView 并按块分段

packages/schemas/ & src/ (Backend Implementation)
├── packages/schemas/src/agent-config/index.ts        # 注册 PromptKeys.REVIEW
├── src/app-hosts/linnya/agent-registry/agents/review/
│   ├── index.ts                                      # Review Agent 定义与工具白名单
│   ├── prompt.ts                                     # Review Agent 提示词模板
│   ├── task.ts                                       # Review 任务配置
│   └── builtinAgents.ts                              # 系统内置角色提示词 (logicCheck/structure/polish)
├── src/app-hosts/linnya/adapters/flow/history-builder/extenders/review-options.extender.ts
├── src/domains/markdown/
│   ├── tools/create-annotations/MarkdownCreateAnnotationsTool.ts # Review 专属工具协议入口
│   └── features/annotations/                                    # ref 解析、目标校验与文档内批注写入
├── src/features/
│   ├── workspace/infrastructure/sqlite/
│   │   ├── schemas/agents.schema.ts                  # Agents 表结构 (id, name, system_prompt...)
│   │   └── services/agents.service.ts                # Agents CRUD 服务
│   └── review/enrichment/review.enricher.ts          # 增强上下文：注入 document_id/review_run_id/agent_name 等
└── src/electron-main/ipc/handlers/workspace/
    └── agents-ipc.ts                                 # Agents IPC (create/list/update/delete)
```

## 入口与导出

- **导出入口**：`index.ts`
  - `export * from './store/reviewStore'`
  - `export { default as ReviewSidebar } from './ui/ReviewSidebar.vue'`

## 核心状态（Pinia Store）

文件：`store/reviewStore.ts`

- **审阅流程状态**：`status`（`idle | creating_agent | processing | results`）
- **角色数据**：
  - `availableAgents`：系统角色 + 用户自定义角色
  - `activeAgentIds`：当前选中的角色 id（最多 3 个）
  - `selectedAgents`（getter）：根据 `activeAgentIds` 取回完整角色对象
- **审阅输入**：`reviewBackground` / `reviewGoal`
- **审阅运行标识**：`currentReviewRunId`（用于后端写入 annotation.meta.reviewRunId，便于分组/回滚）
- **结果筛选（按角色）**：
  - `activeAgentFilter`：`'all' | string`
  - 说明：筛选发生在 `ReviewDashboard.vue`（基于 `annotationStore.annotations`），store 不再维护 `filteredMessages`

Review 列表完全来自当前编辑器文档中的批注。

## 视图与组件关系

### ReviewSidebar（容器/路由）

文件：`ui/ReviewSidebar.vue`

- 通过 `reviewStore.status` 在 4 个视图间切换：
  - `ReviewSetup`：配置页（角色 + 背景/目标）
  - `ReviewAgentCreator`：创建/编辑自定义角色
  - `ReviewProcessing`：审阅进行中
  - `ReviewDashboard`：结果页
- 挂载时拉取自定义角色；监听当前文档路径变化并调用 `handleDocumentSwitch` 中止旧审阅、重置状态；卸载（关闭面板）时调用 `cancelReview('panel-close')`。

### ReviewDashboard（结果页）

文件：`ui/views/ReviewDashboard.vue`

- 顶部 Tabs：`全部 + selectedAgents`（按角色筛选）
- 结果列表：使用 `ReviewMessageCard` 展示 Review 批注（`meta.source === 'review'`）
- 支持从结果卡片触发定位：向 window 派发 **`locate-annotation`** 事件（携带 `annotationId`）
- 删除：调用 `annotationStore.removeAnnotation(annotationId)`

### ReviewMessageCard（结果卡片）

文件：`ui/components/ReviewMessageCard.vue`

- 右上角操作（hover 显示）：定位（可选）、关闭（删除消息）
- hover 只做阴影变化（避免边框导致的视觉跳动），并通过列表容器 padding 保证阴影不被截断

## 与 Annotation 和 Document Session 的联动

Review 批注由后端工具批量附加到目标 root block 并落为数据库新版本。前端在每段完成以及中止/失败收尾时，只要仍停留在同一文档会话，就通过 `refreshMarkdownDocumentSession` 同步数据库快照并推进会话基线，同时保留审阅期间的独立正文编辑。定位、编辑和删除继续走 Annotation feature 的文档 transaction。

## 常见修改点（给维护者）

- **修改顶部 Tab 逻辑**：优先调整 `reviewStore.activeAgentFilter` 与 `ReviewDashboard.vue` 的筛选逻辑（基于 `annotation.meta.agentId`）。
- **新增/调整角色能力**：
  - 系统角色：改 `reviewStore.availableAgents` 的内置列表
  - 自定义角色：改 `reviewAgentsService.ts`（agents IPC）与 `ReviewAgentCreator.vue`
- **调整分段策略**：改 `config/contextConfig.ts`（例如 `maxBlocksPerChunk`）
- **调整调用/中止/失败策略**：改 `orchestration/createReviewRunOrchestrator.ts` 与 `functions/reviewRunPolicy.ts`；当前严格顺序用于保证每次工具调用都基于上一版文档继续写入

状态与流程边界：`store/reviewStore.ts` 仅同步保存状态；`runtime.ts` 按 Pinia 实例装配角色 IPC 与审阅运行编排；`functions/` 保存纯规则判定与文案投影；`ui/` 只负责展示与触发动作。
