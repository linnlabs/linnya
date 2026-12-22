# 文档标签

文档区顶部的标签栏状态：每个项目各自一组已打开的文档，只在内存里，重启不恢复，没有数量上限。

- 单击打开文档就开一个新标签，已打开的文档只切换过去；没有临时标签。
- 新标签插在当前标签右侧；关闭当前标签后回到最近用过的标签，一个不剩时关闭文档区域。
- 放不下时横向滚动，有标签的一端淡出；右端“全部标签”按最近使用列出并可筛选。
- 右键：关闭、关闭其他、关闭右侧、全部关闭、重新打开刚关闭的（最多回溯 20 个）。
- 快捷键：`Ctrl+Tab` / `Ctrl+Shift+Tab` 按最近使用切换，`⌘W` 关闭当前标签，`⇧⌘T` 重新打开（Windows/Linux 用 `Ctrl`）。设置窗、弹窗、确认框或图片预览开着时这三个快捷键被接住但不动背后的标签：放行的 `⌘W` 会落到 Electron 默认菜单、关掉整个窗口。没有弹窗也没有打开文档时 `⌘W` 照旧交给系统。
- 项目概览、知识库等整页不是标签，打开时标签栏收起但标签保留。整页上 `⌘W` 返回工作区，不关闭收起的文档；`Ctrl+Tab` 打开离开前所在项目里最近用过的文档。快捷键由常驻的 Header 监听（`app/layout/composables/useDocumentTabShortcuts.ts`），不随标签栏卸载。规则在 `app/layout/functions/documentTabShortcut.ts`。
- 文档被删除时标签随之移除，不进入“重新打开”记录；项目被删除时整组丢弃。

目录：

- `definitions/`：标签、标签组和关闭结果的类型。
- `functions/`：全部状态变换的纯函数（打开、关闭、重新打开、按最近使用循环、删除）。
- `store/`：按项目存取标签组。

标签只记录状态，不打开文档。点标签、关标签、删除后的切换都经 `app/layout/orchestration/documentTabs.ts` 回到正式文档导航（`WorkspaceNavigationPort.openDocument` / `closeWorkspaceDocument`），活动文档完成打开后才记成标签。等待挂载和读取期间不修改标签、最近访问顺序或已有标签名。关闭操作涉及当前标签时，等导航保存并成功切换或关闭文档后才移除选中的标签。重新打开刚关闭的标签也等导航真正打开成功后才从关闭记录移出；被后续点击接管或打开失败时保留，且只改动这一项，不覆盖等待期间新关闭的标签。保存失败时保留编辑器、整组标签和关闭历史，并显示保存错误。

验证入口：`pnpm exec vitest run apps/renderer/app/document-tabs apps/renderer/app/layout/orchestration/documentOpenRecovery.integration.test.ts apps/renderer/app/layout/orchestration/workspaceNodeDeletion.test.ts`。
