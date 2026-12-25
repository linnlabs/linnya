# Workspace Sidebar 领域能力

这个目录只保留 workspace domain 自己的项目、文件树、菜单与拖放能力。

容易混淆的一点：`app/layout/sidebar` 是应用布局里的左侧栏组合面；`domains/workspace/ui/sidebar` 是 workspace 领域贡献给左侧栏的业务能力。两者不能合并。

- 放 `domains/workspace/ui/sidebar`：项目、文件树、节点菜单、拖放、项目/文件创建等只属于 workspace 的能力。
- 放 `app/layout/sidebar`：同时拼接 workspace、conversation、knowledge base、plugin store 或 app navigation 的组合代码。

跨 workspace、conversation、knowledge base 的侧边栏组合由 `app/layout/sidebar/WorkspaceSidebarSurface.vue` 持有。

## 当前形态

侧栏有两个导航形态：

- 列表态：展示新对话、知识库、插件、项目列表，以及项目展开后的对话列表。Linnya 助手入口的真实工作台能力尚未实现，当前暂不展示。
- 项目态：聚焦单个项目，顶部显示返回、项目名和“对话 / 文件”分段；文件页独占整个侧栏内容高度。

`sidebarNav` 是导航形态，归属 `app/layout`；它不能从 workspace scope 推导，因为列表态点项目对话会切 scope，但侧栏仍停留在列表态。

`sidebarMode` 只在项目态里表示子标签。列表态始终展示对话维度，不读取 `sidebarMode` 决定主分支。

新建项目的按钮在「项目」标题右侧，一直显示；标题固定在列表顶部，项目再多也不会滚走。知识库只从列表态的入口进，标题栏不再放按钮，进入某个项目后需先返回列表态。

## 数据流

- `app/layout/sidebar/Sidebar.vue` 持有布局壳尺寸、拖拽和布局状态连接。
- `app/layout/sidebar/WorkspaceSidebarSurface.vue` 负责跨 domain 拼接项目列表、项目文件、对话列表和知识库入口。主文件只保留 app-level 串联职责，顶部导航、内容区、资源预览等展示拆在 `app/layout/sidebar/components/`。
- `app/layout/sidebar/components/SidebarProjectGroup.vue` 负责“项目行 + 项目对话列表”的混合展示，因为它同时依赖 workspace 项目和 conversation 列表。
- workspace domain 组件只接收明确数据和回调，不直接 import conversation domain 的 store、UI 或 orchestration。
- `index.ts` 是 app 组合面使用 workspace 侧边栏能力的公开出口，避免 app 层散落依赖内部路径。
- 对话列表和历史操作属于 conversation domain；项目/文件树、项目创建和文件菜单属于 workspace domain。

## 文件结构

- `components/`：workspace 侧边栏内部弹窗、右键菜单等不依赖 conversation 的组件。
- `file-tree/FileTreeView.vue`：项目态文件树。展开的树拍平成一列行，只挂载可视范围附近的 `TreeItem`。
- `composables/`：文件拖放、文档操作、项目操作、右键菜单等侧栏业务能力。
- `store/sidebarProjectExpansionStore.ts`：列表态项目展开状态。
- `functions/`：仅存放侧栏内可测试的纯函数规则。
- `index.ts`：workspace sidebar 的窄公开入口，仅暴露 app 组合面需要的能力。

## 交互边界

- hover 偷看浮层已经删除，侧栏不再使用项目文件 / 对话历史预览弹窗。
- 底部不再放“对话 / 文件”全局切换，只保留账户区域的预留容器。
- 跨 domain 的 workspace scope、conversation 打开、VFS runtime context 刷新不写进 workspace 领域组件内部规则；app 组合面只发出明确事件或调用已有窄口。
- 文件树刷新规则位于 `app/layout/functions/workspaceVfsRuntimeContext.ts`，避免 UI 组件暗中承担跨 domain 判断。
- 普通创建、AI 辅助创建和点击项目共用 app 层 `openProjectWorkspaceFromSidebar`：先保存并停用旧文档，再提交导航 scope、项目列表投影、草稿与文件树。创建入口不得提前调用 store 切 scope；否则旧文档会被误认为属于新项目。AI 初始化显式要求新草稿，即使目标仍是当前项目。
- 创建回执与项目事实通知返回相同目录时不重复写状态，避免重启未完成的列表位移动画。
- 项目历史预热后的空结果直接用于展开；首次挂载不强制重查，后台刷新不切回骨架，展开高度只由实际内容决定。
- 新建弹窗的“模板”行来自 [`features/project-templates`](../../features/project-templates/README.md)：打开弹窗前读一次启用插件的模板，没有模板时整行不出现；所选模板随普通创建和 AI 辅助创建一起提交。
- 创建成功即关闭弹窗，目录通过 `refreshProjectCatalog` 刷新，不重新进入整栏加载骨架屏；已有项目节点保留，新项目从顶部淡入并推动列表下移。打开创建弹窗时先把列表滚回顶部，减少动态效果设置下使用即时滚动。
- 删除通过 app 注入的回调完成跨域收尾。确认框明确说明文档、全部对话及关联数据会一并删除，并停止运行中的对话任务。确认即消费弹窗意图，避免清理等待期间重复提交。Backend 完整清理成功后进入干净草稿；失败保留项目入口并明确提示部分内容可能已删除，可重试。
- `pnpm run test:conversation-resource-link:electron` 覆盖打开项目文档后通过真实弹窗创建空项目，检查项目身份、空文件树、旧文件 session 退出、旧节点保留及真实位移/淡入；随后从真实菜单删除普通项目，核对确认范围、项目会话与工作目录删除且另一项目仍可正常打开。普通/AI 创建及保存失败边界另由 app/layout 的 `createProjectNavigation.integration.test.ts` 覆盖；删除失败与删除其他项目由 `projectDeletion.integration.test.ts` 覆盖。
- 对话置顶状态由后端持久化并参与列表排序，侧栏本地排序只用于点击后的即时反馈，规则需与后端保持一致。
- 项目菜单的删除可用性来自项目契约 `canDelete`。侧栏只能消费能力，不要按项目名称推断默认项目。
- 文件树只挂载可视范围附近的行（`composables/useFileTreeWindow.ts`），一个几百条目的项目因此少占几十 MB。改这一块时注意：
  - 行的位置在 `functions/fileTreeRows.ts` 里按固定行高累加，不逐行测量；改侧栏行高或行间距要同步改那里。
  - 停靠行和等待改名的行滚出视野也不卸载，焦点、打开的菜单、正在拖动的行和没改完的名字都靠它保住。新增只存在组件里的行内状态时，要么让这一行成为停靠行，要么把状态放进 store。
  - 不能假设某个文件的行一定在 DOM 里；要定位到它，先改停靠行或滚动过去。
  - 视野上方的条目增减时，眼前的行留在原处，停在最顶端时除外。行是绝对定位的，浏览器不会自动对齐，由上面的 composable 在绘制前处理。
  - 每一行自带拖放的接收目录：离它最近的真实目录，含这一行自己；没有就交给项目根目录。系统视图目录不接收。
  - 切到“对话”时文件面板只是藏起来，这时读到的高度和滚动位置都是 0，不能拿来算；切回来时浏览器会恢复原位置。
- 文件树按 WAI-ARIA 树视图做键盘操作，规则在 `functions/fileTreeKeyboard.ts`（纯函数，带测试），`composables/useFileTreeKeyboard.ts` 由 `FileTreeView` 提供给每一行 `TreeItem`：
  - Tab 只占一个位置（roving tabindex）：停靠点那一行 `tabindex=0`，其余 `-1`；Tab 进树落在停靠点，再按一次离开整棵树。停靠点优先上次停留的行（键盘移过去或鼠标点过），它被折叠、删除或被搜索过滤掉时退到选中的文件，再退到第一行。
  - 按键表：上下逐行（只走看得见的行，到头不循环）；右键展开收起的目录、展开的目录进到第一个子项；左键收起展开的目录、其余回到父目录；Home / End 首尾；Enter 与鼠标单击相同；F2 改名；Shift+F10 或菜单键打开“更多”菜单。带 Cmd / Ctrl / Alt 的组合键不归树处理，留给全局快捷键。
  - F2 与菜单里的“重命名”走同一个入口（`workspaceHandleMenuSelect` 的 `rename` 动作），能力判断也取同一份菜单选项，没有“重命名”的节点按 F2 不做事。树只处理焦点在行本身时的按键，改名框里按 F2、方向键都不归树。
  - 焦点回到原行：菜单收起（Esc、点外面、选完一项）、改名提交或取消后，焦点若掉到 body 就还给这一行；焦点已交给改名框、确认框或鼠标点的地方时不抢。
  - “更多”按钮不进 Tab 顺序（否则每行要按两次 Tab），悬停或键盘聚焦本行时出现；鼠标点行也会让行取得焦点，但只有 `:focus-visible` 才画焦点环、露出按钮。
  - 整棵树在 DOM 上是一列兄弟节点，层级用 `aria-level` / `aria-setsize` / `aria-posinset` 表达，外面那层容器是 `role="none"`。
  - 不做首字母跳转：文件名多是中文，按键要经过输入法，拿不到汉字，只对英文名有用；侧栏已有“搜索文件”。不做 Shift+方向键扩展多选和键盘删除：鼠标多选、删除可用，键盘版的提示与确认方式没有定（用户 2026-12-13 定）。

## 样式约定

侧栏样式由 workspace domain 样式入口聚合。普通节点样式必须收口到 `.workspace-sidebar` 和组件根类下；Teleport 菜单必须使用自身唯一 wrapper 类。

新增样式优先放到对应组件或 feature 的 domain CSS 中。只有真正跨 domain/插件稳定复用的基础浮层、控件或变量，才允许进入 `@linnya/renderer-ui` 的对应 feature；不得重新建立 Host `shared/styles` 杂物目录。

项目创建动效与空项目展开使用独立门禁：`LINNYA_CONVERSATION_E2E_SCENARIO=project-creation node scripts/e2e/conversation-navigation/run-electron-conversation-navigation-e2e.mjs`。它打开隔离 Electron 窗口，延迟重复目录响应验证只移动一次，并逐帧检查空抽屉不超出最终高度；不调用系统文件管理器。资源链接定位的系统交互继续属于独立 `resource-link` 场景。
