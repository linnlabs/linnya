# 项目的本地文件夹

新建和编辑项目弹窗里的“本地文件夹”一行。它的含义、哪些位置不能选、存在哪里，都由 [Project domain](../../../../../../src/domains/projects/README.md#本地文件夹) 决定；本 feature 只做 Renderer 这一侧：

- `ui/ProjectLocalFolderField`：显示当前文件夹，点击打开系统窗口选择，可以清空。界面不列出文件夹里的文件。
- `orchestration/chooseProjectLocalFolder`：系统窗口选完后请 Backend 核对，拿到要登记的真实路径；不能用时在这一行下面说明原因。
- `orchestration/loadProjectLocalFolder`：编辑已有项目时读取登记。

规则：

- 表单只在用户选了或清空后才带 `localFolder`。文件夹找不到时显示“找不到”，其他信息照常能改。
- 弹窗不等文件夹读完再打开：它可能在断开的网络磁盘上。

验证：`pnpm exec vitest run --config vitest.renderer.config.ts apps/renderer/domains/workspace/ui/sidebar`。
