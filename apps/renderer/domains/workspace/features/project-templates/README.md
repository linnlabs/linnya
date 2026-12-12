# 新建项目的模板

新建项目弹窗里的“模板”下拉。模板由启用插件在 Backend 贡献（合同见 [Plugin Host Contract](../../../../../../packages/plugin-host-contract/README.md#项目概览页与项目模板)），Host 的项目创建流程见 [Project domain](../../../../../../src/domains/projects/README.md)。本 feature 只做 Renderer 这一侧：

- `orchestration/loadProjectTemplates`：每次打开新建弹窗前经 `projectGateway.listTemplates` 读取一次，不缓存，因为插件随时可能启停。读取失败记日志并按没有模板处理，不挡住新建空白项目。
- `functions/projectTemplateChoices`：下拉选项（第一项固定是“空白项目”）、下拉值与模板标识的互换、创建结果里模板初始化状态对应的提示。

规则：

- 没有任何模板时弹窗不出现模板行，与没有这项功能时一致；编辑项目不涉及模板。
- 模板身份是“插件 ID + 模板 ID”，不同插件可以有同名模板。
- 模板名称与说明是插件自己的文案键，由插件 Renderer 登记文案；没登记时直接显示文案键。
- 普通创建和 AI 辅助创建都带上所选模板；AI 规划在模板内容建好之后开始。
- 模板初始化失败或模板在提交前已停用时，项目照常创建并打开，提示换成警告；插件给的失败原因只进日志。

验证：`pnpm exec vitest run apps/renderer/domains/workspace/ui/sidebar` 覆盖弹窗模板行与提交、读取失败和初始化失败的提示。
