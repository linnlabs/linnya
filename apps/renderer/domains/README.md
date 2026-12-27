# linnya 前端 `domains/` 架构总览

> 这里描述 `apps/renderer`（Electron 渲染进程）的前端架构，重点解释 `domains/*` 的定位、边界与扩展方式。

---

## 核心心智模型（TL;DR）

- **`app/` = 壳（Shell）**：应用入口、全局布局、页面/场景装配。
  - 顶层场景分发在 `apps/renderer/app/App.vue`（按 `layoutStore.state.scene` 渲染 workspace / knowledge-base / plugin-store）
  - 全局布局在 `apps/renderer/app/layout/*`
  - 页面/场景壳在 `apps/renderer/app/pages/*`
- **`domains/` = 领域能力（Capabilities）**：Editor / Workspace / Conversation / Settings / Sheets 等“能独立成立的业务模块”。
  - 领域模块应该尽量做到：**可以被不同 Page 复用**，而不是绑定某个具体页面布局
- **`shared/` = 跨域稳定基础设施（Infrastructure）**：通用 UI primitive、平台 IPC 封装和不含业务规则的基础能力（如操作系统平台判断 [`shared/utils/platform`](../shared/utils/README.md#操作系统平台判断sharedutilsplatform)）。
  - 被多个 domain 使用不是上提 `shared/` 的充分条件。有明确 owner 的业务能力应保留在原 domain，其他 domain 通过 public contract、port 或 application use case 协作；禁止用 `shared/` 规避所有权设计。

> Page vs Domain 的更详细解释见：`apps/renderer/app/pages/README.md`

---

## 渲染进程入口（应用初始化）在哪里看？

入口在 `apps/renderer/app/main.js`，它做的事情大致可以按“基础设施优先”的顺序理解：

- **Vue/Pinia 初始化**：`createApp(App)` + `createPinia()` + pinia persist
- **全局样式/指令注册**：例如某些 editor feature 的指令注册
- **本地化地基注册**：[`app/localization`](../app/localization/README.md) 注册各模块 catalog，并通过窄 port 向 shared 基础控件提供默认文案解析能力
- **关键 store 预热**：
  - `shared/stores/ui`：纯 UI 偏好、弹窗等非导航状态
  - `app/navigation`：当前项目 / Linnya 助手 scope 与草稿对话状态
  - [`app/active-document`](../app/active-document/README.md)：当前活动文档状态；内部存储位于 `app/store`，不执行保存流程
  - `domains/model-configuration/features/model-catalog`：模型目录 lifecycle 与预加载
  - 知识库由插件 runtime 启用后按需读取；Host 入口不预加载其目录
  - `app/update/store/updateStore`：更新弹窗 IPC 监听（含 renderer-ready 握手）

如果你在排查“启动阶段才会发生”的问题，优先从这里顺藤摸瓜。

---

## 工程配置速记：Vite / tsconfig（常见疑问）

### 渲染进程用的是 Vite 还是 Webpack？

- **渲染进程使用 Vite（不是 webpack）**
  - 根脚本：`package.json` 里 `dev:frontend`/`build:frontend` 都是 `vite` / `vite build`
  - 配置文件：`vite.config.mjs`

`vite.config.mjs` 里还包含一些对开发定位很重要的工程事实：

- **路径别名与副作用一致性**：Renderer 可见入口由 `scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog.ts` 唯一登记；Vite/Vitest 从目录投影，TypeScript 消费生成的 `apps/renderer/tsconfig.paths.generated.json`。由于 Vite 对 `resolve.alias` 产出的绝对路径不读取 `package.json#sideEffects`，`vite.config.mjs` 同时配置 `createPackageSideEffectsResolver` 作为 Rollup `treeshake.moduleSideEffects` 回退，确保别名导入与包内相对导入并发解析时副作用标记和分块哈希一致
- **开发代理**：`/api` 代理到 `http://127.0.0.1:3000`（TS 后端 Express）
- **WASM/顶层 await**：启用 `vite-plugin-wasm`，并以 `chrome130` 目标直接使用 Electron Chromium 原生顶层 await 与 esbuild 压缩
- **dev server headers**：配置了 COOP/COEP（用于 WASM / sharedArrayBuffer 等场景）

### tsconfig 会不会“只 include src”，导致前端不参与类型检查？

- **不会。**类型检查所有权按两层分工，无覆盖空窗：
  - **Renderer 生产 profile（`apps/renderer/tsconfig.json`，命令 `pnpm run typecheck:renderer`）**：继承无 `paths/include` 的 `tsconfig.bundler-base.json` 与生成的 `apps/renderer/tsconfig.paths.generated.json`，使用 `vue-tsc` 检查 Renderer 全部生产 `.ts`/`.tsx`/`.vue`/`.js`/`.d.ts` 源码，不再继承 Host 的混合 aliases。生产 profile 排除 test/spec/bench，且已清零并由 `pnpm run guard:tsc-baseline`（`.baseline/renderer-typescript-errors.txt`）锁定 0 错误。
  - **全仓聚合检查（根 `tsconfig.json`，命令 `pnpm run guard:tsc-baseline` 内的根 `tsc`）**：覆盖 Host `src/`、`packages/plugin-host-contract/`、Shell E2E fixtures/harness，以及 `apps/renderer/**/*.ts|d.ts|vue`（含纯 UI 测试与跨层 parity 测试；跨层测试同时由 `vitest.renderer.config.ts` 的 `renderer-host-integration` project 复用根 Vitest resolver，纯 UI 测试的 `renderer` project 只使用 Renderer catalog）。根配置不启用 `allowJs`，未迁为 TS 的旧 `.js` 依赖与测试夹具债继续由 `.baseline/typescript-errors.txt` 只降不升基线治理。

Renderer resolver profile 的允许入口与维护规则：

- **唯一真源**：`scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog.ts` 统一登记四类允许入口，并投影到 `apps/renderer/tsconfig.paths.generated.json`、Vite 与 Renderer Vitest：
  - `renderer-local`：`@/*`、`@app/*`、`@shared/*`，均只指向 `apps/renderer`（`@shared/*` 永远不指向后端 `src/shared/*`；跨进程稳定合同使用明确 public specifier）。
  - `browser-package`：`@app/schemas*`、browser-safe workspace 包与纯类型 `@linnya/plugin-host-contract/renderer*` 等；`@linnya/renderer-ui/*.css` 属于 package asset，不进入 TypeScript/JS catalog。
  - `renderer-host-facade`：仅 `@plugin/renderer/*`（映射到 `src/plugin-sdk/renderer/*`），禁止宽泛 `@plugin/*`。
  - `plugin-renderer-entry`：Host Renderer 实际消费的插件公开 `renderer`/`shared` 入口，不 deep import 插件内部。
- **禁用边界**：`@linnya/plugin-host-contract/backend*`、`@plugin/backend/*`、`src/electron-main/*`、`src/tools/*`、`src/app-hosts/*` 与历史后端别名不得进入 Renderer profile。
- **变更与门禁**：新增或调整 Renderer 可见 bare specifier 只修改 catalog，再运行 `pnpm run generate:renderer-module-resolution`；禁止手改 `apps/renderer/tsconfig.paths.generated.json` 或在 Vite/Vitest 另加同义 alias。`pnpm run guard:renderer-module-resolution` 校验目录目标、生成漂移、Renderer UI package exports 对账、跨层测试登记与生产导入边界，并已接入 CI。
- **独立包与插件**：官方插件各自继承 `packages/plugins/tsconfig.base.json`（扩展自 `tsconfig.package.json`），独立维护 artifact `tsconfig.json` 与 typecheck，不消费 Host Renderer profile；`tsconfig.package.json` 仅面向 workspace package 与插件，不代表整个仓库的 TS 只看 `src/`。

---

## `domains/*` 的通用目录约定（推荐）

不同 domain 复杂度不同，不要求完全一致，但建议尽量收敛到下面的结构，以便“看目录就能定位到该去哪里改”。

- **`ui/`**：该领域的可视组件（Vue SFC），以及少量与 UI 强绑定的 composables  
- **`store/`**：只持有状态，暴露同步 action 和 selector；业务规则放 `functions/`，网络请求、多步流程和异步处理放 `orchestration/`。编排计算并校验结果后调用 store action，store 不反向调用编排，也不直接读写其他 domain 的 store。存量副作用不构成新代码的例外。
- **`services/`**：副作用与对外通信（IPC/HTTP/文件系统/长任务/调度器等），对上层暴露清晰 API
- **`features/`**：按“特性”拆分的组合模块（通常跨 UI + service + extension + store 的一组能力）
- **`docs/`**：领域内文档/约束/协议（有复杂约束的 domain 强烈建议维护 docs）
- **`shared/`**（domain 内部）：仅供本 domain 复用的工具/类型/纯函数（不要被其他 domain 引用）
- **`index.ts` / `index.js`**：该 domain 的统一导出入口（减少深层路径依赖）

你可以在这些现有模块里看到不同程度的落地：

- `domains/editor/`：典型“强领域”结构（blocks/extensions/features/services/ui/core）
- `domains/conversation/`：典型“事件驱动 + 投影”结构（services/messageProjection、orchestration、history、store、ui）
- `domains/workspace/`：典型“文件/项目管理”结构（store + file-manager service + sidebar/home UI）
- `packages/plugins/knowledge/src/renderer/`：独立插件页面、项目关联与摄入任务，通过窄 Host SDK 和插件 IPC 协作
- `domains/settings/`：设置壳、contribution registry、Settings Kit 与设置本地化
- `domains/model-configuration/`：模型目录、Provider connection projection、自定义模型注册与用途绑定

---

## 顶层场景与导航怎么工作？

当前架构没有引入 Vue Router，而是由 app/layout 提供一套**明确的场景与导航编排**：

- **场景状态源**：`apps/renderer/app/layout/store/layoutStore.ts` 中的 `scene`
- **业务 scope 权威**：`apps/renderer/app/navigation/index.ts`
- **顶层分发**：`apps/renderer/app/App.vue` 按 `scene` 异步渲染 `WorkspaceStage / KnowledgeBasePage / PluginStorePage`
- **唯一导航入口**：`apps/renderer/app/layout/orchestration/workspaceNavigation.ts`
- **跨 domain 调用入口**：`apps/renderer/shared/ports/workspaceNavigationPort.ts`
- **文档 surface ready 契约**：`apps/renderer/shared/ports/documentSurfaceRuntimePort.ts`
- **平台 Markdown 富文本实例契约**：`apps/renderer/shared/ports/markdownDocumentEditorRuntimePort.ts`

这套设计的目标是：顶层场景切换、navigation scope、文档 runtime 生命周期各自只有一个权威来源。domain 内部如果需要“打开文档 / 进入知识库 / 切换工作台”，只能通过 `workspaceNavigationPort` 表达意图，不能直接 import app/layout 或操作 layout store。

核心边界：

- `layoutStore` 只保存 scene、pane placement、宽度、activeDocument 等布局/几何状态；
- `navigationScope` 只保存当前项目或 Linnya 助手 scope、草稿对话、最近活跃会话；
- `uiStore` 不再保存导航状态；
- `workspaceNavigation` 负责保存旧文档、停用 file-manager session、等待 DocumentSurface ready、激活新文档 runtime；
- 通用 DocumentSurface ready 不认识 Tiptap；Markdown file handler 通过独立 Markdown editor port 等待具体实例；
- 折叠 pane 只改变 `visible/occupied`，不销毁文档 runtime。

---

## 新增一个顶层场景怎么做？

这里的“顶层场景”指：新增一个和 `workspace / knowledge-base / plugin-store` 同级的 app shell 场景。普通 workspace 内能力优先作为 pane、modal、popover 或 domain feature 接入，不要轻易新增顶层场景。

### 1) 新建 Page（场景壳）

在 `apps/renderer/app/pages/<NewPage>/<NewPage>.vue` 创建页面组件：

- **Page 只做装配**：组合/摆放若干 domain 的 UI，不要在 Page 内实现领域业务逻辑
- 参考：`apps/renderer/app/pages/README.md`

### 2) 扩展 app/layout scene 与导航命令

不要这么做。`uiStore` 已经退出导航主路径，不能再新增旧的顶层视图字段或 `show*`。

新增场景需要先在 app/layout 的定义层扩展 scene 契约，再由 `workspaceNavigation` 增加一个窄命令。这个命令必须说明进入场景前如何处理当前文档 runtime：保存、deactivate、保留还是拒绝切换。

### 3) 在 `App.vue` 注册该 Page

在 `apps/renderer/app/App.vue`：

- `import` 新 Page
- 在 `<template>` 里按 `layoutStore.state.scene.kind` 增加分支

### 4) 如需布局差异，在 `AppLayout.vue` 加条件

在 `apps/renderer/app/layout/AppLayout.vue` 按需处理：

- 需要全屏/特殊留白：在 `app-scene-shell` 上加一个 host 自有场景 class（参考 `for-workspace-stage` / `for-knowledge-base`）；插件文档的外壳样式必须放在插件自己的 `stylesheets` contribution 中
- 只在某些场景出现的全局 UI：通过 scene selector 或 app/layout composable 判断，不读取 domain 内部状态

### 5) 找到“入口按钮/触发点”，调用你的 action

触发点可能在：

- Header：`apps/renderer/app/layout/AppHeader/*`
- Workspace 侧边栏/列表：`apps/renderer/domains/workspace/ui/*`
- 对话居中工作台：`apps/renderer/app/pages/ChatCentricPage/`
- 领域内部某个 CTA：调用 `getWorkspaceNavigationPort()` 暴露的窄命令

如果切换涉及项目作用域，必须通过 `navigationScope` 的公开 action 或 `workspaceNavigation` 编排更新。禁止新增 project scope store 或让 domain 直接写 layout state。

---

## 新增一个 domain（新增一个领域能力）怎么做？

### 1) 先定义“边界”

写清楚三件事（越短越好）：

- **它的输入是什么**：来自用户 UI？来自 IPC/HTTP？来自另一个 domain 的事件？
- **它的输出是什么**：提供什么组件/服务/状态？对外暴露哪些 API？
- **它拥有哪些状态所有权**：哪些状态只能由它修改（避免“多处写同一份状态”）

### 2) 建目录 + 统一出口

建议最小结构：

```text
apps/renderer/domains/<domain>/
├─ index.ts            # 统一导出（新文件建议用 ts）
├─ ui/                 # 领域 UI
├─ services/           # 副作用/网关/调度
└─ store/              # Pinia store（可选，但常见）
```

然后在 `index.ts` 做一个“公共 API 面”导出（避免别人深层 import 你的内部文件）。

### 3) 决定它如何被“挂载使用”

常见两种方式：

- **作为某个 Page 的主体视图**：在 `app/pages/*` 组合并渲染该 domain 的 UI
- **作为全局能力/面板**：例如挂在 `AppLayout`（右侧面板、全局模态框、全局工具条等）

### 4) 避免 domain 间耦合失控

- 如果 A domain 需要依赖 B domain 的内部类型/实现，通常是架构信号：
  - **优先**把“公共契约/类型/纯函数”上提到 `apps/renderer/shared/`（或更上层 packages，如果存在）
  - 或者通过 service 层做“边界 API”，不要直接 import 对方的内部模块

---

## 现有 domains 导航（从总览跳到细节）

- **Editor**：`apps/renderer/domains/editor/README.md`
  - 相关全局文档：`apps/renderer/docs/STREAMING_PARSER_GUIDE.md`、`apps/renderer/docs/PLUGIN_INTERACTION_GUIDE.md`、`apps/renderer/docs/KEYBOARD_HANDLING_GUIDE.md`
- **Workspace**：`apps/renderer/domains/workspace/README.md`
  - 文件管理与会话打开：`apps/renderer/domains/workspace/services/file-manager/README.md`
- **Inbox**：`apps/renderer/domains/inbox/README.md`（项目收件箱弹层、未处理计数快照、安全外链与手工交给 Agent；不新增全局场景）
- **Scheduled Tasks**：`apps/renderer/domains/scheduled-tasks/README.md`（定时 Agent 与本地命令、目录变化触发及运行记录）
- **Conversation（AI 助手）**：`apps/renderer/domains/conversation/docs/README.md`
- **KnowledgeBase**：`packages/plugins/knowledge/src/renderer/README.md`
- **Settings**：`apps/renderer/domains/settings/`（设置壳、contribution registry、Settings Kit 与本地化集成）
- **Workbench（跨项目工作台）**：`apps/renderer/domains/workbench/README.md`
- **Model Configuration**：`apps/renderer/domains/model-configuration/`（Provider 连接、自定义模型注册、目录 projection 与用途绑定；不拥有推理运行时）

---

## 一个“快速定位”技巧（建议记住）

当你不知道“应该把代码放哪”时，优先按下面顺序判断：

1. **这是某个领域能力本身吗？** → 放 `domains/<domain>/...`
2. **这是一个顶层页面/场景装配吗？** → 放 `app/pages/...`
3. **这是跨领域的基础设施/通用能力吗？** → 放 `shared/...`
4. **这是全局布局/全局 UI（头部/侧边栏/全局模态框）吗？** → 放 `app/layout/...`


`skills/` 拥有用户 Skill 安装、当前文件编辑、升级与卸载设置页；从公开 index 向 Settings 注册异步页面，业务流程和文件规则不进入设置壳。
