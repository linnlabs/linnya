块级时光机（BlockHistory）
=========================

> 为单个块提供「版本快照 + 时光机」能力：列表查询、时间轴浏览、并排对比和版本恢复。
>
> 设计上与 Revision（修订痕迹）解耦：**历史版本只作为外部快照，不进入 ProseMirror schema。**

## 目录结构

```text
BlockHistory/
  index.ts                  # 对外统一导出：运行入口、UI 组件、工具类型
  README.md                 # 本文件

  store/
    useBlockHistoryStore.ts # 全局单例 Store，管理版本数据与 UI 状态

  functions/
    readBlockHistoryPanelState.ts # 历史面板展示状态与恢复前确认规则

  orchestration/
    ensureBlockHistoryLoadedForRootBlockId.ts
    toggleBlockHistoryForRootBlockId.ts
    restoreBlockHistoryVersionForRootBlock.ts

  ui/
    HistorySideBySide.vue   # 左右分栏对比视图（当前块 vs 选中历史版本）
    HistoryTimeline.vue     # 底部时间轴控制器，负责版本选择与恢复入口

  styles/
    block-history.css   # 块历史模式样式

  utils/
    createHistoryEditor.ts  # 历史视图专用 TipTap Editor 配置（只读）
    historyExtensions.ts    # 历史 Editor 的扩展组合（schema 精简版）
    RootBlockHistory.ts     # 历史视图用 rootBlock 节点扩展（无 NodeView，仅渲染）
    scrollSync.ts           # 分栏视图滚动同步与滚动辅助工具
```

## 核心设计思想

- **块级而非文档级**
  - 历史数据以 `target_block_id` 为主键维度存储，配合 `document_node_id` 区分文档。
  - 每个块有自己的版本列表，可独立浏览、对比和恢复，而不影响其它块。

- **快照而非增量 diff**
  - 数据层面存的是完整 `RootBlock` 的 `content_json`（序列化 JSON），不存增量 patch。
  - 编辑器将当前内容与选中的只读历史快照并排展示。

- **与编辑器 schema 解耦**
  - 主编辑器使用的是完整的 RootBlock schema + 丰富 NodeView。
  - 历史视图使用 `RootBlockHistory` + `historyExtensions`：
    - content 里只允许一部分文本类块：`baseBlock | headingBlock | listItemBlock | quoteBlock | codeBlock`；
    - 不挂 NodeView，只通过 `renderHTML` 复用 `.root-block-outer` / `.root-block` DOM 结构和样式。
  - 这样可以：
    - 共享样式与视觉结构；
    - 避免在历史视图中引入图片、音频等复杂块带来的交互和 schema 负担。

- **单例 Store，按文档和段落隔离**
  - 前端状态先按文档 ID 分份，再按段落 ID 保存，不把不同文档拼成一个全局段落键：
    - 两篇文档（复制文档或从同一份内容导入）含有相同段落 ID 时，各自的版本列表、加载中与已加载为空、历史面板和选中版本互不影响；
    - 读取和写入统一走 `store` 方法并显式传 `(documentNodeId, blockId)`，调用方不各自拼接字符串键；
    - 异步读取结果写回发起请求时携带的文档，切到另一篇文档后才返回也不会写进另一篇；
    - `runtime.ts` 的 `useBlockHistory` 与状态入口 `useBlockHistoryState` 保留 Renderer 单例；菜单 Provider、`BlockView`、`History*` 组件都读写同一份状态；
    - 视图状态只有 `none` 和 `side-by-side`；`setViewMode / selectVersion` 更新后，面板和时间轴同步响应。

## 数据流与 IPC 交互

- **前端 Store：`useBlockHistoryStore.ts`**
  - 状态按文档 ID 分份，文档内再按段落 ID 保存：
    - `versionsByDocument: Record<string, Record<string, BlockVersion[]>>`
    - `uiStateByDocument: Record<string, Record<string, BlockHistoryUiState>>`
  - `readModel.ts` 的版本摘要和历史模式块列表也只读取当前文档那一份；`useBlockHistoryUi`、`History*`、块菜单和 `BlockChromeHost` 从现有文档来源（`fileStore.currentFilePath`、编排入参或 `documentNodeId` prop）取得当前文档 ID，和段落 ID 一起传给 store。
  - 公开入口 `runtime.ts` 装配状态和异步命令；store 不加载 Gateway、不反向调用编排。删除后的邻居选择在 `functions/projectBlockHistoryAfterDeletion.ts` 计算，再通过同步 action 提交。
  - 读模型、视图和编排静态引用同一份 `runtime.ts`，随编辑器分块加载。第一次调用 `useBlockHistory` 时才通过 `createBlockHistoryGateway` 绑定 Preload，注入自有 store 的编排可在没有 Electron 的环境运行。
  - 文档会话关闭时由 `closeMarkdownDocumentSession` 调用 `clearDocumentBlockHistory(documentId)` 释放该文档这一份内存状态，避免状态随打开过的文档一直累积。
- 关键方法：
    - `loadBlockHistory(documentNodeId, blockId)`：从后端加载指定文档、指定块的版本列表；加载中和结果都按文档与段落分别记录。
    - `hasVersions(documentNodeId, blockId)`：判断该文档段落是否已经成功读取过（空数组也算已知）。
    - `createVersion(params)`：为指定文档的 `RootBlock` 内容创建新版本（手动 / AI / 恢复），前插到该文档段落已读到的列表；列表还没读过或文档已关闭时不写入，下次读取时一并得到。
    - `restoreVersion(documentNodeId, blockId, versionId)`：请求后端基于某个版本恢复，并刷新该文档段落的本地列表。
    - `deleteVersion(versionId)`：删除指定版本，并在所属文档段落的本地状态中维护选中版本的回退逻辑。
    - `setViewMode / selectVersion / isInHistoryMode / exitHistoryMode`：按文档和段落驱动 UI 层的历史模式与选中版本。
    - `clearDocumentBlockHistory(documentNodeId)`：清理一篇文档的全部块历史状态。
- **Feature orchestration**
  - `ensureBlockHistoryLoadedForRootBlockId(documentNodeId, blockId)` 预取指定块的版本列表，按钮从列表派生摘要。只有成功读取后才记为已知，失败允许再次进入。
  - `createBlockHistoryActions` 在共享运行时内按文档和块合并尚未完成的列表读取，包括等待中的请求。最多同时读取 8 个块，给保存和其他交互留出 RPC 容量。只有历史列表读取参与排队，写操作不经过这条队列。
  - `toggleBlockHistoryForRootBlockId(documentNodeId, blockId)`：统一 left-handle / 旧 BlockChrome 的历史入口语义，负责打开 / 关闭 side-by-side。
  - `restoreBlockHistoryVersionForRootBlock(...)`：统一历史版本恢复流程，可选择先为当前内容创建快照，再替换当前 rootBlock 内容。

- **IPC Gateway：`apps/renderer/shared/ipc/blockHistoryGateway.ts`**
  - 提供类型安全的调用封装：
    - `listVersions / getVersion / createVersion / restoreVersion / getLatestVersion / getVersionCount / deleteVersion`
  - 数据库读写由 App Server 的 [Markdown 块历史](../../../../../../src/domains/markdown/features/block-history/infrastructure/sqlite/blockHistoryService.ts)负责，Main 只转发已登记的 IPC 调用。

- **调用入口示例**
  - 块操作菜单（`commonProvider`）中：
    - `openBlockHistory`：点击「查看历史版本」时，调用 `loadBlockHistory` 后进入 `side-by-side` 视图。
    - `createBlockVersion`：点击块菜单「记录一个版本」时，将当前 `RootBlock` JSON 序列化为 `contentJson` 并写入后端。

## UI 视图职责划分

- **`HistorySideBySide.vue`**
  - 用途：主编辑器右侧的只读对比视图。
  - 特点：
    - 使用 `useEditor(createHistoryEditorOptions())` 创建一个只读的 TipTap 实例。
    - 监听 `selectedVersion` 与 `historyEditor`，将 `version.content_json` 包装为 `doc` + `rootBlock` 后注入。
    - 只负责渲染内容，不再直接渲染恢复/关闭按钮（交互由外层容器或时间轴负责）。

- **`HistoryTimeline.vue`**
  - 用途：底部时间轴 + 版本选择 & 快速恢复。
  - 特点：
    - 将版本列表反转为「最旧 -> 最新」用于时间轴排布。
    - 根据圆点几何中心和鼠标坐标计算最近版本，支持点击与拖拽滑块选择版本。
    - 通过 `emit('restore', versionId)` 将恢复操作上抛；虚拟化主路径由 `BlockChromeHostHistoryPanel` 接住，再调用 `restoreBlockHistoryVersionForRootBlock` 做确认弹窗、快照策略和内容替换。非虚拟化旧路径仍由 `useBlockHistoryUi` 承接。

## BlockChromeHost 边界

大文档 rootBlock 渲染虚拟化路径中，历史入口与面板已经拆成两层：

- `BlockChromeHostLeftHandle.vue`：只负责版本按钮摘要、预加载历史版本、打开 / 关闭历史模式。
- `BlockChromeHostHistoryPanel.vue`：只在处于历史模式的当前 block 上挂载，负责把历史头部、右侧对比面板和时间轴 Teleport 回 `.root-block` 文档流。

Host 不直接理解版本恢复规则：

- 当前内容是否已有快照，由 `functions/readBlockHistoryPanelState.ts` 判断。
- 恢复历史版本、按需创建当前内容快照、替换 ProseMirror rootBlock 内容，由 `orchestration/restoreBlockHistoryVersionForRootBlock.ts` 执行。
- `HistorySideBySide` 和 `HistoryTimeline` 由 BlockHistory feature 提供，Host 负责挂载和事件转交。

## 工具与算法

- **`scrollSync.ts`**
  - 功能：
    - `createScrollSyncer`：在左右两列容器之间同步滚动，支持比例同步或直接 `scrollTop` 同步。
    - `useScrollSync`：Vue Composable 版本，用于在组件内方便初始化 / 销毁。
    - `scrollIntoViewIfNeeded`：辅助滚动某行到可视区域。
    - `getScrollRatioDiff`：计算两列滚动比例差异（用于调试或对齐判断）。

- **`historyExtensions.ts` & `createHistoryEditor.ts`**
  - 目的：提供一个**只读、轻量**的 TipTap 编辑器配置，专用于历史面板展示。
  - 关键点：
    - 禁用 `history / dropcursor / gapcursor` 等编辑相关功能。
    - 使用 `RootBlockHistory` 代替主编辑器的 RootBlock，避免挂载 NodeView。
    - 共享 `lowlight` 实例，保证代码块语法高亮一致。

## 与 Revision 的关系与边界

- BlockHistory 负责的是：**「时光机级别」的快照管理**，粒度在块级，操作的是整棵 `RootBlock` 子树。
- Revision 负责的是：**「行内/词级」的修订痕迹**，通过 marks / 自定义 node + diff 算法在主文档内就地展示。
- 两者的交互方式建议：
  - AI 润色 / 修订可以在完成后，选择性地调用 BlockHistory `createVersion` 做一个快照，用于之后的大版本回滚。
  - BlockHistory 不直接改写 Revision schema，而是通过 Block 内容的整体替换，让 Revision 仅关注当前版本内的细粒度变更。

## 版本入口与左侧控制岛设计

### 设计决策：为什么放在左侧？

版本入口（`BlockVersionHandle`）放在块的**左侧**，与 `DragHandle` 组成「左侧控制岛」，而不是放在右侧。核心理由：

1. **阅读流与重要性**：人类从左到右阅读，左侧信息天然更受关注。版本是块的「身份属性」，不是「旁注」。
2. **避免右侧遮挡**：右侧有 `AnnotationPanel`，如果版本按钮也放右侧，会有遮挡和拥挤问题。
3. **语义统一**：左侧 = 块的「身份 + 操作」区（Identity + Control），包括结构操作（拖拽）和时间维度（版本）。右侧 = 阅读视角的「旁注/审阅」区（批注）。
4. **未来扩展**：左侧控制岛可以容纳更多标签（AI 生成标记、锁定标记等），形成统一的块元信息入口。

### 自适应布局

根据块高度自动切换布局模式：

- **垂直排列**（默认，块高度 ≥ 36px）：
  - 版本按钮在上，拖拽手柄在下
  - 适合多行文本块
  
- **横向排列**（紧凑模式，块高度 < 36px）：
  - 版本按钮在左，拖拽手柄在右
  - 适合单行文本、标题等矮块
  - 通过 `ResizeObserver` 监听块高度变化，动态添加 `.is-compact` 类

### 相关文件

- **组件**：
  - `apps/renderer/domains/editor/ui/components/BlockLeftHandleGroup.vue`：左侧控制岛容器
  - `apps/renderer/domains/editor/ui/components/BlockVersionHandle.vue`：版本按钮组件
  
- **Composable**：
  - `apps/renderer/domains/editor/ui/composables/useBlockVersionHandle.ts`：版本按钮状态与自适应逻辑
  
- **样式**：
  - `apps/renderer/domains/editor/styles/layout/block-layout.css`：控制岛布局定位
  - `apps/renderer/domains/editor/features/BlockHistory/styles/block-history.css`：版本按钮视觉样式

### 交互行为

- **显隐**：与 `DragHandle` 一致，`root-block-outer:hover` 时显示
- **点击**：直接打开 Side-by-Side 历史视图，自动选中最新版本
- **仅在有历史版本时渲染**：通过 `useBlockVersionHandle.hasHistory` 控制

## 使用建议

- **在块菜单中集成**
  - 「记录一个版本」：在用户觉得当前内容值得存档时手动触发，类型标记为 `'manual'`。
  - 「AI 润色后自动保存版本」：可选，将 AI 结果写入 BlockHistory 并在 `originType` / `originMetadata` 中携带模型与 diff 统计信息。
  - 「查看历史版本」：只在该块存在历史版本时保持可用；无历史时在菜单层面直接禁用，避免空视图。

- **通过版本按钮快速访问**
  - 有历史版本的块，左侧会显示时钟图标按钮
  - 点击即可直接进入历史视图，无需打开菜单

- **开发调试**
  - 可以在 `useBlockHistory` 中临时打印 `versionsByDocument` 与 `uiStateByDocument` 观察状态流转。
  - 配合 `apps/renderer/docs/AI-REVISION&TRACK-CHANGES-V3.md` 理解整体「修订 + 历史」系统的分层与演进方向。
